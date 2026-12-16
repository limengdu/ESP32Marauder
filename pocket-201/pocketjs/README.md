# PocketJS touch prototype for the XIAO ESP32-C5

This firmware runs the launcher on the 240 × 296 ST7789 with CST816D touch. It uses the [same wiring](../README.md#hardware) as the USB preview. Each of the twelve cards opens its own bilingual view, using the data model, view templates and controls from the [handheld preview](../../xiao-console/pocket/). The two launcher pages and their menus run on the board. Wi-Fi starts in the off state.

The cards use simulated data. The Wi-Fi form in the pull panels controls the real station. The monitor keeps input in a local demo log. Table exports open a sample view and file actions show a summary. Map records, history and sample results live in RAM. The [USB preview](../README.md) supports browser downloads.

- Swipe horizontally to change pages. A 72-pixel drag switches pages by default. A quick flick can be as short as 26 pixels. The standard setting uses a 120-pixel drag.
- Pull down from either launcher page for **Quick controls**. Tap the Wi-Fi row for connection settings, the language tile to change language, **All tools** for the directory or the charge bar for **Device**.
- Swipe up from the launcher for **Settings**. Open **Wi-Fi**, change **Language**, tap **Page swipe** to toggle Short or Standard, or open **Clock** to adjust the time. Language and swipe distance are saved on the device. An 18-pixel drag in the opposite direction dismisses a panel, starting anywhere on it. Drag the top handle down to close **Settings** or the bottom handle up to close **Quick controls**. A 10-pixel drag from the handle, a quick flick in the same direction or a tap on the handle closes the panel. Panel opening uses a 54-pixel drag or a 22-pixel flick.
- Open **Wi-Fi scan** to browse the sample list. The fixed top row holds **All**, **2.4G**, **5G** and search. The magnifier turns blue while a text filter is active. Tap the gear beside **Start scan** for options. Swipe right to go back.
- Open **All tools** to scroll the directory. Swipe right or tap the top-left arrow to go back. Tap the house to return to the launcher.
- Open **Device** at the bottom right of page two. Tap **English** or **简体中文** beside the simulation speed to switch language. The default simulation speed is **1×**. The task indicator at the top of the launcher returns to the current task. The device remembers the selection across restarts. A new installation starts in English.
- The launcher uses the [single-cell voltage curve](../README.md#battery-estimate-and-bat-voltage) through 3.945 V and scales its upper range to a 4.116 V full reference for this board. A small deadband keeps readings stable near full charge. **Device** shows BAT voltage. USB charging and current draw affect the estimate.
- The time of day starts at `--:--` after a cold boot. Use **+ 1 h** and **+ 1 m** in **Settings → Clock**, or connect the original board to the Mac and double-click [sync.command](sync.command) to set local time. The serial command is `THHMMSS` followed by a newline. Timers use elapsed hardware time independently of this setting.

## Wi-Fi

Open **Wi-Fi** from either panel. Tap **Network name**, enter the name, tap **Next**, enter the password, then tap **Done** and **Connect**. The keyboard supports printable ASCII, including spaces. **ABC** changes letter case, **123** opens numbers, and **#+=** opens additional symbols. The connection form accepts network names up to 32 bytes and personal WPA2/WPA3 passphrases of 8–63 characters. The status changes to **Connected** after the station receives an IP address. **Cancel** stops an attempt and **Disconnect** stops an active session. The driver uses RAM storage. Enter the passphrase again after a reboot or disconnect.

## Isolated build

The build uses ESP-IDF 6.1.1, Python, Node.js, Playwright with Chromium, Bun and a locally supplied CJK OpenType font. The build script verifies the PocketJS 0.17.0 source and precompiled RV32IMAC runtime archives by SHA-256. It stages C5 target support, QuickJS-NG 0.14.0, the app, the generated icon and text catalog, and the dependency caches under the build directory. The C5 target mapping is local to this project. The SDK's precompiled runtime supplies the Rust code.

From this directory with the local ESP-IDF environment and a space-free build path:

```sh
get_idf
idf.py --version
python build.py --font /path/to/NotoSansCJKsc-Regular.otf --bun /path/to/bun --work /private/tmp/xiao-pocketjs
```

The build output is under `<work>/fw/build`. To install on a matching 8 MB flash, 8 MB PSRAM board with the preview bootloader already installed, close the preview, verify the port and run the following from `<work>/fw`. This updates the partition table and application while keeping the existing NVS region and bootloader. The application partition starts at 0x10000 and occupies 4 MiB.

```sh
python -m esptool --chip esp32c5 -p PORT -b 460800 --after watchdog-reset write-flash --flash-mode dio --flash-freq 80m --flash-size 8MB \
  0x8000 build/partition_table/partition-table.bin 0x10000 build/pocketjs_c5.bin
```

## Display and tests

PocketJS handles navigation, layout and touch. The build extracts the interactive preview templates from `xiao-console/pocket` and bakes glyphs, icons and the example map layers in an offline browser. The card renderer sends drawing commands and uses matching touch regions. The C display adapter caches the fixed header, actions and scrollable content separately in PSRAM. Scrolling changes the visible row offset. The application and host use the same 30 Hz cadence.

The build runs the battery, page-turn, panel gestures, bilingual navigation, task timing and keyboard checks in `controls.test.ts`. Pass `--bench` to test the firmware with scripted contacts. This mode keeps language and swipe preferences in memory. Collect the serial stream after boot. Each `CHECK` records a route and position, and each `IMAGE` contains 296 run-length encoded RGB565 rows. The sequence visits both launcher pages and all twelve cards, dismisses Quick controls twice, switches language and tests the Wi-Fi sample filters, details and duration selector. `BENCH` measures display transfers. `TIMER` records elapsed time from the first displayed countdown frame. Build with the default options and flash the resulting application for manual touch.

## Previous PocketJS launcher on this Mac

Double-click [previous.command](previous.command) to restore the local application and partition table for `d8a3e6b`, then synchronize the clock. Run `./previous.command --check` for a read-only verification of the archive, board identity and serial port availability.

## Return to the USB preview on this Mac

The local archive in `../.local/restore/03a9f9f/` contains the prior build, partition table, configuration and sources. Run `./restore.command --check` to verify the checksums, original board and available serial port. Double-click [restore.command](restore.command) to write the previous table and application and launch the USB preview. Keep its terminal open to stream the simulator. The corresponding Git revision is `03a9f9f`.
