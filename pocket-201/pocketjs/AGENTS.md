# AGENTS.md

> **Scope:** Standalone ESP-IDF `v6.1.1` + PocketJS `0.17.0` / QuickJS-NG `0.14.0` handheld firmware under `pocket-201/pocketjs/` for Seeed Studio XIAO ESP32-C5.

## Handheld Firmware Commands

<!-- agents-md:generated:begin commands -->
| Intent | Exact Command | Scope & Notes |
|---|---|---|
| Build & JS unit tests | `get_idf && python3 pocket-201/pocketjs/build.py --font /path/to/NotoSansCJKsc-Regular.otf --bun /path/to/bun --work /private/tmp/pocketjs-c5` | Stages app, bakes glyphs, runs `controls.test.ts` & `idf.py build` |
| Host C unit test | `cc -std=c11 -Wall -Werror pocket-201/pocketjs/main/position.c pocket-201/pocketjs/position_test.c -o /tmp/pos-test && /tmp/pos-test` | Sibling tests: `ble_adv`, `csi_model`, `detect_core`, `lan_util`, `pcap_buf` |
| Flash preserving NVS | `esptool --chip esp32c5 -p PORT -b 460800 --after hard-reset write-flash --flash-mode dio --flash-freq 80m --flash-size 8MB 0x8000 partition-table.bin 0x10000 pocketjs_c5.bin` | Run from staged build dir; keep `nvs` (`0x9000`) intact |
| Sync wall-clock | `./pocket-201/pocketjs/sync.command` | Sends `THHMMSS` over USB serial after flashing |
<!-- agents-md:generated:end -->

## Firmware Invariants
- Keep `pocket-201/pocketjs/partitions.csv` (`nvs` `0x9000` 24 KB, `factory` `0x10000` 7 MB) and `pocket-201/pocketjs/sdkconfig.defaults` (PSRAM 80M, `CONFIG_IEEE802154_ENABLED=y`, NimBLE external alloc) unchanged unless storage limits change.
- Keep Tailwind classes in `pocket-201/pocketjs/app/launcher.tsx` and `pocket-201/pocketjs/app/network.tsx` within the 6 baked font slots (`0, 1, 2, 3, 8, 9`), using `text-xs` only in regular weight.
- Allocate large buffers (512 KiB PCAP ring, scan tables, display layers) in PSRAM (`MALLOC_CAP_SPIRAM`); keep DMA TX buffers (such as 802.15.4 TX frames) in static internal DRAM.
- Keep `pocket-201/pocketjs/app/labels.json` and `pocket-201/pocketjs/cards.json` synchronized in `[en, zh-CN]` arrays; pass a panel `bg` to `text()` in `pocket-201/pocketjs/app/canvas.js` for automatic marquee scrolling on overflow.
- After flashing physical hardware, verify touch responsiveness, display frame rate (`fps >= 55`), internal heap (`>= 24 KB`), and Wi-Fi auto-reconnect (`STATUS` / `PING` over USB).
