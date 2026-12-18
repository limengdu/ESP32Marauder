# AGENTS.md

> **Scope:** Zero-build Chrome/Edge Web Serial console and 240×296 / 480×320 standalone simulators under `xiao-console/`.

## Console Commands

<!-- agents-md:generated:begin commands -->
| Intent | Exact Command | Scope & Notes |
|---|---|---|
| Local server | `python3 -m http.server 8765 --bind 127.0.0.1 --directory xiao-console` | Required origin for Web Serial API |
| JS syntax check | `node --check xiao-console/app.js` | Fast syntax check before browser smoke test |
| Rebuild offline previews | `python3 tools/build_pocket_preview.py && python3 tools/build_handheld_preview.py` | Updates `xiao-console/pocket/index.html` and `c5-handheld-preview.html` |
| Preview bundle tests | `python3 -m unittest discover -s tools -p 'test_*.py'` | Validates generated preview outputs |
<!-- agents-md:generated:end -->

## Console Contracts
- Files are native browser ES modules with no bundler; increment `?v=<n>` query parameters in `xiao-console/index.html` whenever modifying `xiao-console/app.js`, `xiao-console/signal-map.js`, or `xiao-console/style.css`.
- Keep translation key parity between `xiao-console/en.json` and `xiao-console/zh-CN.json`.
- Keep `C5SYNC` (`BEGIN/AP/MAP/ALERT/BLE/ZB/ZBCH/END`) and `PING` (`C5 PONG pocketjs`) handlers aligned with `pocket-201/pocketjs/main/main.c`.
