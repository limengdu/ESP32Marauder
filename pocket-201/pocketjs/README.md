# PocketJS on the XIAO ESP32-C5

The bilingual launcher runs on the 240 × 296 ST7789 with CST816D touch. The [wiring](../README.md#hardware) matches the USB preview. The device reads its local hardware, its own Wi-Fi connection and optional GPS input over USB. The [browser simulator](../../xiao-console/pocket/) is a separate application with example data.

## Card data

| Card | Source and scope |
| --- | --- |
| Wi-Fi Scan | Availability status for nearby network scanning. Scanning and its filters are disabled in this build. The gear opens connection settings. |
| Dual band | Latest available reading for each band in the connection history. Each reading comes from a separate connection. |
| Signal map | Select a grid cell and tap **Record** to store the current connection’s signal level there. The grid resets when the link changes or drops. |
| Motion | Availability status only. Motion sensing is unavailable. |
| Bluetooth | The chip capability comes from the hardware feature flags. The Bluetooth service is disabled. |
| Tools | Directory of local pages including **My Wi-Fi**, connection settings, clock and language. |
| Signal | Up to 60 readings from the current connection at about one per second, with minimum and maximum values in dBm. **Restart chart** clears the window. |
| Local IP | IP address, gateway and subnet mask for the device’s own connection. |
| GPS | Current validated USB fix, or a waiting state. |
| Capture | Availability status only. Packet capture is unavailable. |
| Event log | USB connection, received byte count, clock sync count and the last 30 status events with time since boot. **Clear** clears the event list. |
| Device | Measured BAT voltage, estimated charge, uptime, USB state, free memory, chip revision and display size. |

## Navigation

- Swipe horizontally to change pages. A 72-pixel drag switches pages by default. A quick flick can be as short as 26 pixels. The standard setting uses a 120-pixel drag.
- Pull down from either launcher page for **Quick controls**. Tap the Wi-Fi row for connection settings, the language tile to change language, **Tools** for the directory or the charge bar for **Device**.
- Swipe up from the launcher for **Settings**. Open **Wi-Fi**, change **Language**, tap **Page swipe** to toggle Short or Standard, or open **Clock** to adjust the time. Language and swipe distance are saved on the device. An 18-pixel drag in the opposite direction dismisses a panel, starting anywhere on it. Drag the top handle down to close **Settings** or the bottom handle up to close **Quick controls**. A 10-pixel drag from the handle, a quick flick in the same direction or a tap on the handle closes the panel. Panel opening uses a 54-pixel drag or a 22-pixel flick.
- Open **Wi-Fi Scan** on the first launcher page. The gear opens manual Wi-Fi settings. Swipe right to return.
- Open **Tools → My Wi-Fi** for the last 12 network and band pairs joined since power-on. The list distinguishes the current link from previous readings. Use **All**, **2.4G**, **5G** and the magnifier to filter this session’s connections. Tap a row for details. While disconnected, tap **Reconnect** to reuse the selected name, enter the password, then tap **Done** and **Connect**. Long network names scroll in their column. Tap the gear to view or clear history. Swipe right to return.
- Open **Tools** to scroll the directory. Swipe right or tap the top-left arrow to go back. Tap the house to return to the launcher.
- Open **Device** at the bottom right of page two. Scroll to the language and clock shortcuts.
- The launcher uses the [single-cell voltage curve](../README.md#battery-estimate-and-bat-voltage) through 3.945 V and scales its upper range to a 4.116 V full reference for this board. A small deadband keeps readings stable near full charge. **Device** shows BAT voltage. USB charging and current draw affect the estimate.
- The time of day starts at `--:--` after a cold boot. Use **+ 1 h** and **+ 1 m** in **Settings → Clock**, or connect the original board to the Mac and double-click [sync.command](sync.command) to set local time. The serial command is `THHMMSS` followed by a newline. Uptime uses the hardware timer independently of the clock.

## Wi-Fi

Open **Wi-Fi** from either panel. Tap **Network name**, enter the name, tap **Next**, enter the password, then tap **Done** and **Connect**. The keyboard supports printable ASCII, including spaces. **ABC** changes letter case, **123** opens numbers, and **#+=** opens additional symbols. The connection form accepts network names up to 32 bytes and personal WPA2/WPA3 passphrases of 8–63 characters. The status changes to **Connected** after the station receives an IP address. **Cancel** stops an attempt and **Disconnect** stops an active session. The driver uses RAM storage. Enter the passphrase again after a reboot or disconnect.

## USB position input

Send newline-delimited NMEA GGA sentences from a GPS receiver through the USB serial port. The receiver input accepts GP and GN talker IDs, UTC time, valid coordinates, fix qualities 1 through 5, a positive satellite count and the NMEA checksum. Altitude in metres is optional. A rejected GGA sentence, USB disconnection or five seconds without a new fix clears the displayed coordinates. The current fix lives in RAM.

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

PocketJS handles navigation, layout and touch. The build reuses the icon paths and color tokens from `xiao-console/pocket` and bakes glyphs and icons in an offline browser. The on-device controller is `preview.js`. The card renderer sends drawing commands and uses matching touch regions. The C display adapter caches the fixed header, actions and scrollable content separately in PSRAM. Scrolling changes the visible row offset. The application and host use the same 30 Hz cadence.

The build runs `controls.test.ts` for battery estimates, gestures, keyboard coverage, bilingual navigation, connection transitions, filtering, long labels, map records and event clearing. The test inputs stay on the build host. Run the USB parser tests with the host C compiler.

```sh
cc -std=c11 -Wall -Werror main/position.c position_test.c -o /private/tmp/pocket-position-test
/private/tmp/pocket-position-test
```

Pass `--bench` to exercise the firmware with scripted contacts. This mode keeps language and swipe preferences in memory. Collect the serial stream after boot. Each `CHECK` records a route and position, and each `IMAGE` contains 296 run-length encoded RGB565 rows. The sequence visits both launcher pages and all twelve cards, dismisses Quick controls, switches language and tests network filters, search, settings and return navigation. `BENCH` measures display transfers. Build with the default options for manual touch.

## Previous PocketJS launcher on this Mac

Double-click [previous.command](previous.command) to restore the local application and partition table for the launcher at `a2c5295`, then synchronize the clock. Run `./previous.command --check` for a read-only verification of the archive, board identity and serial port availability.

## Return to the USB preview on this Mac

The local archive in `../.local/restore/03a9f9f/` contains the prior build, partition table, configuration and sources. Run `./restore.command --check` to verify the checksums, original board and available serial port. Double-click [restore.command](restore.command) to write the previous table and application and launch the USB preview. Keep its terminal open to stream the simulator. The corresponding Git revision is `03a9f9f`.
