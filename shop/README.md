# Secret Shop helper

The program behind Heirloom's Secret Shop screen. `refresher.py` is the loop, `vision.py` finds buttons and items
in a picture of the game, `window.py` finds, captures and clicks the game window, and `service.py` connects them
to Heirloom. It runs on the Python in `importer/python` (see `importer/python.ts` for its libraries).

The pictures in `templates/` are cropped from the game at a 1108x623 window, the size the helper sets the game to
on Start. `config.json` holds the tuning: match threshold, delays and how the shop list is scrolled.
