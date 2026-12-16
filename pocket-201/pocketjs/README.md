# PocketJS touch prototype for the XIAO ESP32-C5

This firmware runs the launcher on the 240 × 296 ST7789 with CST816D touch. It uses the [same wiring](../README.md#hardware) as the USB preview. The on-board UI includes two launcher pages, a 16-entry directory, device settings, and a shared 30-second timer demonstration on the other detail pages. The [USB preview](../README.md) contains the full simulated workflows. Wi-Fi starts in the off state. The launcher and timer run locally.

- Swipe horizontally to change pages. A 72-pixel drag switches pages by default. A quick flick can be as short as 26 pixels. The standard setting uses a 120-pixel drag.
- Pull down from either launcher page for **Quick controls**. Tap the Wi-Fi row for connection settings, the language tile to change language, **All tools** for the directory or the charge bar for **Device**.
- Swipe up from the launcher for **Settings**. Open **Wi-Fi**, change **Language**, tap **Page swipe** to toggle Short or Standard, or open **Clock** to adjust the time. Language and swipe distance are saved on the device. Swipe back in the opposite direction or tap the bottom handle to close a panel.
- Open **All tools** to scroll the directory. Swipe right or tap the top-left arrow to go back. Tap the house to return to the launcher.
- Open **Device** at the bottom right of page two. Tap **Language** to switch between English and Simplified Chinese. The device remembers the selection across restarts. A new installation starts in English.
- The launcher uses the [single-cell voltage curve](../README.md#battery-estimate-and-bat-voltage) through 3.945 V and scales its upper range to a 4.116 V full reference for this board. A small deadband keeps readings stable near full charge. **Device** shows BAT voltage. USB charging and current draw affect the estimate.
- The time of day starts at `--:--` after a cold boot. Use **+ 1 h** and **+ 1 m** on **Device**, or connect the original board to the Mac and double-click [sync.command](sync.command) to set local time. The serial command is `THHMMSS` followed by a newline. Timers use elapsed hardware time independently of this setting.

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

PocketJS owns the widgets, input recognition, navigation, scrolling physics, and layout. The C display adapter stores the rendered pages, pull panels, list rows and a cache-aligned transfer buffer in PSRAM. During motion it copies the visible pixels to a DMA buffer and overlaps LCD transmission with the next input and layout pass. The application and host use the same 30 Hz cadence. The adapter and launcher share the 240-pixel page width, the 48-pixel directory header, the 222-pixel viewport, and sixteen 45-pixel rows.

The build runs the battery, page-turn and keyboard checks in `controls.test.ts`. Pass `--bench` to the build command for automated testing. This mode supplies scripted contacts in place of physical touches and keeps its language selection in memory. Collect the serial stream after boot. `CHECK` records route and scroll position. `IMAGE` blocks contain 296 rows of run-length encoded RGB565 pixels. `BENCH` measures submitted frames through the completion of the last LCD transfer. `TIMER` reports the time since the first displayed countdown frame. Build again with the default options and flash the resulting application for manual use.

On this XIAO ESP32-C5HR8 at 240 MHz with 80 MHz PSRAM and a 40 MHz display bus, the short-swipe test recorded 26.7 frames/s for horizontal paging and 28.1 frames/s for directory scrolling. The test includes the movement before a gesture is recognized. The display showed every countdown value from 30 to 0 in 30,014 ms. The station test starts and stops the Wi-Fi driver. Router association, physical touch latency and viewing conditions require separate checks.

## Previous PocketJS launcher on this Mac

Double-click [previous.command](previous.command) to restore the local application and partition table for `2cd213d`, then synchronize the clock. Run `./previous.command --check` for a read-only verification of the archive, board identity and serial port availability.

## Return to the USB preview on this Mac

The local archive in `../.local/restore/03a9f9f/` contains the prior build, partition table, configuration and sources. Run `./restore.command --check` to verify the checksums, original board and available serial port. Double-click [restore.command](restore.command) to write the previous table and application and launch the USB preview. Keep its terminal open to stream the simulator. The corresponding Git revision is `03a9f9f`.
