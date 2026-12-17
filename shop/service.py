"""The Secret Shop helper Heirloom starts when the player presses Start.

Epic Seven runs as administrator, and Windows ignores clicks sent to such a window by an ordinary program, so
this helper is started as administrator (one Windows prompt per run). Heirloom itself is not, which is why the
two talk over a local connection instead of the usual pipes: Heirloom listens on 127.0.0.1, this connects,
proves it is the helper Heirloom started with a one-time token, and is handed the settings for the run.

    Heirloom -> helper   {"config": {...}}   once, then   {"stop": true}
    helper -> Heirloom   {"hello": token, "admin": bool}
                         {"log": {"t": "12:00:01", "lvl": "INFO", "m": "..."}}
                         {"stats": {"refreshes": 0, "spent": 0, "bought": {...}, "elapsed": 0}}
                         {"done": true}   or   {"error": "..."}

Every line of a run is also written to a file in Heirloom's data folder (shop/run-<date>-<time>.log), so
there is a record of an overnight run whatever happened to Heirloom or the game. The newest ten are kept.

Closing the connection from either side ends the run. The loop itself is in refresher.py, vision.py and window.py.

    python service.py --port N --token T [--dry-run]
"""

from __future__ import annotations

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
# Started without a console, there is nowhere to print to
if sys.stdout is None:
    sys.stdout = open(os.devnull, "w")
if sys.stderr is None:
    sys.stderr = open(os.devnull, "w")

import argparse  # noqa: E402
import ctypes  # noqa: E402
import json  # noqa: E402
import logging  # noqa: E402
import socket  # noqa: E402
import threading  # noqa: E402
import time  # noqa: E402


def is_admin() -> bool:
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return False


class Link:
    """The connection to Heirloom: one JSON object per line, each way."""

    def __init__(self, port: int):
        self.sock = socket.create_connection(("127.0.0.1", port), timeout=10)
        self.sock.settimeout(None)
        self.reader = self.sock.makefile("r", encoding="utf-8", newline="\n")
        self.lock = threading.Lock()
        self.open = True

    def send(self, message: dict):
        if not self.open:
            return
        try:
            with self.lock:
                self.sock.sendall((json.dumps(message) + "\n").encode("utf-8"))
        except OSError:
            self.open = False

    def read(self) -> dict | None:
        try:
            line = self.reader.readline()
        except OSError:
            line = ""
        if not line:
            self.open = False
            return None
        try:
            message = json.loads(line)
        except ValueError:
            return {}
        return message if isinstance(message, dict) else {}


class LinkLog(logging.Handler):
    def __init__(self, link: Link):
        super().__init__()
        self.link = link

    def emit(self, record):
        self.link.send({"log": {"t": time.strftime("%H:%M:%S", time.localtime(record.created)),
                                "lvl": record.levelname, "m": record.getMessage()}})


RUN_LOGS_KEPT = 10


def run_log(folder: str) -> logging.Handler | None:
    """A handler that writes the run to a new file in the folder, after removing all but the newest few."""
    try:
        old = sorted(name for name in os.listdir(folder) if name.startswith("run-") and name.endswith(".log"))
        for name in old[:max(0, len(old) - (RUN_LOGS_KEPT - 1))]:
            try:
                os.remove(os.path.join(folder, name))
            except OSError:
                pass
        handler = logging.FileHandler(os.path.join(folder, time.strftime("run-%Y-%m-%d-%H%M%S.log")), encoding="utf-8")
    except OSError:
        return None  # a run without a file beats no run
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s", datefmt="%Y-%m-%d %H:%M:%S"))
    return handler


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, required=True)
    ap.add_argument("--token", required=True)
    ap.add_argument("--dry-run", action="store_true", help="look only: report what was recognised, click nothing")
    args = ap.parse_args()

    link = Link(args.port)
    link.send({"hello": args.token, "admin": is_admin()})
    first = link.read() or {}
    settings = first.get("config")
    if not isinstance(settings, dict):
        return

    try:
        import refresher as R
        import window as W
    except Exception as e:  # a missing library, most likely
        link.send({"error": f"The Secret Shop helper could not start: {e}"})
        return

    log = logging.getLogger("e7ss")
    log.addHandler(LinkLog(link))

    with open(os.path.join(HERE, "config.json"), "r", encoding="utf-8") as f:
        cfg = json.load(f)
    cfg["skystone_budget"] = max(0, int(settings.get("budget", cfg["skystone_budget"])))
    cfg["keep_alive_on_leave"] = bool(settings.get("keepAlive", True))
    cfg["buy_targets"] = ["covenant_bookmark", "mystic_medal"] + (["friendship_points"] if settings.get("friendship") else [])
    # Pictures saved when something unexpected is on screen go to Heirloom's data folder, not the install folder
    folder = settings.get("debugFolder")
    if isinstance(folder, str) and folder:
        os.makedirs(folder, exist_ok=True)
        R._ext_dir = lambda: folder
        file_log = run_log(folder)
        if file_log:
            log.addHandler(file_log)

    if not args.dry_run and not is_admin():
        link.send({"error": "The helper isn't running as administrator, so Epic Seven would ignore its clicks."})
        return
    gw = W.find_game_window()
    if gw is None:
        link.send({"error": "Epic Seven isn't running."})
        return
    if args.dry_run and not is_admin():
        cfg["auto_resize"] = False  # resizing an administrator's window needs administrator rights too

    if args.dry_run and W.is_minimized(gw.hwnd):
        link.send({"error": "Epic Seven is minimized, so its screen can't be read. Restore the window; it can stay behind others."})
        return

    R.reset_abort()
    bot = None
    try:
        bot = R.Bot(cfg, gw)
    except Exception as e:
        link.send({"error": f"Could not read the Epic Seven window: {e}"})
        return

    def listen():
        # A stop request, or Heirloom going away, ends the run
        while True:
            message = link.read()
            if message is None or message.get("stop"):
                R.request_abort()
                return

    def report():
        while link.open and not finished.is_set():
            send_stats()
            finished.wait(0.5)

    def send_stats():
        st = bot.stats
        elapsed = int(time.time() - bot.started_at) if bot.started_at else 0
        link.send({"stats": {"refreshes": st["refreshes"], "spent": st["skystones_spent"],
                             "bought": dict(st["bought"]), "elapsed": elapsed}})

    finished = threading.Event()
    threading.Thread(target=listen, daemon=True).start()
    threading.Thread(target=report, daemon=True).start()
    try:
        if args.dry_run:
            log.info("Looking only: nothing will be clicked. Window is %dx%d.", gw.width, gw.height)
            R.dry_run(bot)
        else:
            R.run(bot)
    except Exception as e:
        log.error("Stopped by an error: %s", e)
    finally:
        finished.set()
        send_stats()
        try:
            bot.close()
        except Exception:
            pass
        link.send({"done": True})


if __name__ == "__main__":
    main()
