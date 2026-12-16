# Listens for the game's network traffic and hands it to Heirloom on request.
#
# The game sends the player's gear and heroes when it loads. This script keeps what it sees on the game's ports
# in memory; nothing is written to disk and nothing leaves this process until Heirloom asks for it.
#
# Heirloom talks to it over standard input, one command per line:
#   DUMP   print everything seen so far as "DATA <hex>" lines, then "DONE"
#   CLEAR  forget everything seen so far
#   QUIT   stop
# and reads standard output:
#   STATUS listening            capture has started
#   STATUS failed <reason>      capture could not start (usually Npcap is missing)
#   SEEN <streams> <bytes>      how much game traffic is held, sent when it changes
#
# Needs Python 3 and, on Windows, Npcap. The scapy library beside this file does the capturing.

import os
import sys
import threading
import time

# The game's servers use these two ports
CAPTURE_FILTER = "tcp and ( port 5222 or port 3333 )"
# Oldest streams are dropped past this, so a long session can't grow without limit
MAX_BYTES = 256 * 1024 * 1024

lock = threading.Lock()
streams = {}  # TCP acknowledgement number -> the payloads sent under it
seen_payloads = set()
held_bytes = 0


def say(line):
    sys.stdout.write(line + "\n")
    sys.stdout.flush()


def remember(packet):
    global held_bytes
    if IP not in packet or Raw not in packet or not packet[Raw].load:
        return
    payload = bytes(packet[Raw].load)
    with lock:
        # The same packet arrives once per network interface it crosses
        if payload in seen_payloads:
            return
        seen_payloads.add(payload)
        streams.setdefault(packet.ack, []).append((packet[TCP].seq, payload))
        held_bytes += len(payload)
        while held_bytes > MAX_BYTES and len(streams) > 1:
            oldest = next(iter(streams))
            for _, dropped in streams.pop(oldest):
                held_bytes -= len(dropped)
                seen_payloads.discard(dropped)


def listen():
    try:
        # Every working interface is watched, so the player never has to pick one
        sniff(
            iface=get_working_ifaces(),
            prn=remember,
            filter=CAPTURE_FILTER,
            session=TCPSession,
            store=False,
            started_callback=lambda: say("STATUS listening"),
        )
        say("STATUS failed capture stopped")
    except Exception as error:  # noqa: BLE001 - whatever went wrong, Heirloom shows it
        say("STATUS failed " + str(error).replace("\n", " ")[:300])


def report():
    last = None
    while True:
        time.sleep(2)
        with lock:
            now = (len(streams), held_bytes)
        if now != last:
            say("SEEN %d %d" % now)
            last = now


def dump():
    with lock:
        groups = [sorted(parts, key=lambda part: part[0]) for parts in streams.values()]
    for parts in groups:
        say("DATA " + b"".join(payload for _, payload in parts).hex())
    say("DONE")


def clear():
    global held_bytes
    with lock:
        streams.clear()
        seen_payloads.clear()
        held_bytes = 0


try:
    from scapy.all import IP, TCP, Raw, TCPSession, get_working_ifaces, sniff
except Exception as error:  # noqa: BLE001
    say("STATUS failed " + str(error).replace("\n", " ")[:300])
    sys.exit(1)

threading.Thread(target=listen, daemon=True).start()
threading.Thread(target=report, daemon=True).start()

for line in sys.stdin:
    command = line.strip()
    if command == "DUMP":
        dump()
    elif command == "CLEAR":
        clear()
    elif command == "QUIT":
        break

# Heirloom closed: stop with it
os._exit(0)
