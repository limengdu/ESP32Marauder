# AGENTS.md

> **Project:** Seeed Studio XIAO ESP32-C5 wireless toolkit combining standalone 60 Hz PocketJS ESP-IDF firmware, classic ESP32 Marauder Arduino firmware, a local Web Serial console, and reference KiCad PCB files.
> **Core Invariants:** Primary target is Seeed Studio XIAO ESP32-C5 (8 MB Flash, 8 MB PSRAM, Wi-Fi 6, BLE 5, IEEE 802.15.4); ESP-IDF `v6.1.1` for `pocket-201/`, Arduino-ESP32 `3.3.4` for `esp32_marauder/`, PlatformIO `native@1.2.1` for host Unity tests; MIT License (`LICENSE`).

## Toolchain & Verification Commands

<!-- agents-md:generated:begin commands -->
| Intent | Exact Command | Scope & Notes |
|---|---|---|
| Native unit tests | `platformio test -e native` | Host Unity suite (`platformio.ini`), PR CI gate |
| Console tool tests | `python3 -m unittest discover -s tools -p 'test_*.py'` | Standalone preview bundle checks |
| Web console preview | `python3 -m http.server 8765 --bind 127.0.0.1 --directory xiao-console` | Serves local Web Serial UI (`xiao-console/`) |
| KiCad DRC gate | `kicad-cli pcb drc --schematic-parity --refill-zones PCBs/FlipperZero/WiFi-Devboard-Pro/WiFi-Devboard-Pro.kicad_pcb` | Run only when modifying `PCBs/` hardware |
<!-- agents-md:generated:end -->

## Architecture & Source-of-Truth Contracts
- `pocket-201/README.md` defines the authoritative XIAO ESP32-C5 to `TK020F1131_PB` 2.01" display pinout (`MOSI=D10, SCK=D8, CS=D1, DC=D0, SDA=D4, SCL=D5`) and onboard BAT divider (`GPIO26`/`GPIO6`).
- `xiao-console/app.js` `C5SYNC` parser and `pocket-201/pocketjs/main/main.c` `EXPORT` emitter must stay schema-aligned.
- `CONTRIBUTING.md` governs CI: iterate locally with scoped native/target checks and reserve `full-hardware-ci` for final PR validation.
- Never hand-edit `.kicad_sch`/`.kicad_pcb` S-expressions or generated HTML bundles (`c5-handheld-preview.html`, `xiao-console/pocket/index.html`).
- Conditional routing: Before changing PocketJS handheld firmware, read `pocket-201/pocketjs/AGENTS.md`; before changing the Web Serial console, read `xiao-console/AGENTS.md`; before changing Arduino targets, read `.github/workflows/build_parallel.yml`.

## Judgment Boundaries
**Always**
- Run scoped verification after edits and explicitly state any checks not executed on physical hardware.
- Preserve unrelated working-tree changes and verify connected board/port identity (`esptool chip-id`) before flashing.

**Ask First**
- Adding third-party dependencies, altering published GPIO pinmaps or `partitions.csv`, editing `.gitmodules` submodules, or dispatching `full-hardware-ci` / release workflows.

**Never**
- Commit secrets, `.DS_Store`, or AI attribution trailers (`Co-authored-by`); fabricate hardware/serial/test logs; delete failing tests; or raw-text edit `.kicad_sch`/`.kicad_pcb`.

## Known Pitfalls
| Symptom | Root cause | Correct practice |
|---|---|---|
| Corner UI clips on 2.01" screen | `TK020F1131_PB` has ~70 px display corner radius | Keep `>= 20 px` corner insets and matching outer pill radii |
| SD save/download fails on C5 | Target board has no SD card slot | Persist runtime records in flash NVS and export via USB `C5SYNC`/`PCAP` |
| Build fails or flash wipes Wi-Fi | Spaces in build path or full-flash chip erase | Use ASCII space-free `--work` dir; flash only `0x8000` and `0x10000`, keeping `nvs` (`0x9000`) |
| Pull-down menu freezes with QuickJS OOM | Adding a 7th font slot or per-second JSX remount | Stay `<= 6` font slots (`0,1,2,3,8,9`), use single-snapshot signals, run idle `JS_RunGC` |
| Canvas view clips or ignores vertical scroll | Content exceeds 185 px viewport with `limit = 0` | Compute `height` and `limit` dynamically from final `pos`; defer paints while `ui_busy` |
| Concurrent radios stall UI or fail 15.4 init | ESP32-C5 is single-core with one shared 2.4 GHz RF front-end | Stop active Wi-Fi/BLE and call `network_suspend_for_154()` before 802.15.4, resume after |
| 802.15.4 shows RF energy but 0 PANs | Non-beacon coordinators stay silent in passive RX | Transmit active 10-byte Beacon Request (`FCF 0x0803`, `Cmd 0x07`) and listen `>= 220 ms`/ch |
| CSI stays `Low data` or `0 samples/s` | 802.11b frames carry no CSI and idle APs emit few OFDM frames | Confirm OFDM traffic on target AP or run 60 s gateway ping self-test |
| Serial monitor hangs or KiCad overwrites edits | Interactive monitors block forever; open KiCad holds `*.lck` | Use bounded non-blocking serial scripts with `HUPCL` cleared; close KiCad before scripted edits |
