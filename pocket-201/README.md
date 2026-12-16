# XIAO ESP32-C5 · 2.01-inch touch preview

The XIAO drives a 240 × 296 ST7789 and returns CST816D touch events and BAT terminal voltage over USB. The Mac runs the [bilingual simulator](../xiao-console/pocket/index.html) in an offline Chromium window. The screen follows the dedicated simulator session. Network readings, captures and GPS positions are samples.

The separate [PocketJS firmware](pocketjs/README.md) runs directly on the XIAO and uses on-board measurements, connection status and optional USB GPS input.

## Run on macOS

Connect the display board with a USB data cable and double-click [preview.command](preview.command). In a terminal, run `./preview.command` in this directory. To select one of several connected boards, pass the serial port as an argument. Keep this process running while using the display. Press Control+C in its terminal to close it. The USB icon on the screen indicates that the device is waiting for the simulator. Reconnecting to the same port restores the session.

The host uses Node.js with `node:zlib.crc32`, the existing Playwright and Chromium cache, and pySerial from the ESP-IDF Python environment. The launcher checks the active environment and local ESP-IDF 6.1 environments. The browser opens the bundled file directly.

- Swipe to change launcher pages and swipe right to return. Scroll within longer lists. Tap **All tools** to open the full directory.
- Swipe left on the first page and select **Device** to switch language or change the clock speed. Timers start at 1× real time. Selecting 5× or 10× adds the multiplier to the timer for the session.
- Language, font size and saved map points are local to this simulator in `.local/preferences.json`. Exported sample files go to `exports/`.
- The screen link accepts RGB565 frame changes. During scrolling, a device advertising `MOVE` reuses rows from the current frame. The host keeps the latest image while the panel is busy. The device checks each reconstructed frame against its CRC32 before writing changed areas to the LCD and requests a full frame if verification fails.

## Hardware

| TK020F1131_PB | XIAO ESP32-C5 |
| --- | --- |
| MOSI | D10 |
| DC | D0 |
| SCK | D8 |
| CS | D1 |
| SDA | D4 |
| SCL | D5 |
| 3V3 | 3V3 |
| GND | GND |

### Battery estimate and BAT voltage

The launcher shows an estimated percentage (≈) and **Device** shows the measured voltage at the XIAO BAT pads. The estimate interpolates the [Zephyr single-cell LiPo voltage curve](https://github.com/zephyrproject-rtos/zephyr/blob/main/include/zephyr/dt-bindings/battery/battery.h#L59-L66) in 10% steps. The curve assumes a resting cell. USB charging, load and cell chemistry affect the estimate. BAT voltage alone cannot establish whether a cell is present.

The [onboard divider](https://wiki.seeedstudio.com/xiao_esp32c5_getting_started/) uses GPIO26 for enable and GPIO6 for measurement. The firmware averages 16 calibrated samples and reports `P201 BAT <millivolts> <spread>` about every 2.2 seconds. Spread is the difference between the highest and lowest samples in millivolts. The host accepts readings from 2000 to 4400 mV with a spread of at most 100 mV after the first frame acknowledgement. The display shows `—` for invalid readings and after seven seconds without an update.

## Build and verify

From this directory, activate the local ESP-IDF environment with `get_idf` and verify `idf.py --version`. The verified target is ESP32-C5, ESP-IDF 6.1.1, 8 MB flash and 8 MB PSRAM. Run `python build.py` to stage the C sources in a temporary directory, then run `idf.py -p PORT flash` from the printed build directory. Flashing replaces the installed application. The USB serial port is shared by the flasher and the preview process. Close the running preview before flashing or testing.

Run `node host/test_frame.cjs` to test the transport encoder against the device decoder with the host C compiler. Run `./preview.command PORT --test` for the hardware transfer test. It sends scripted menu gestures in an isolated preview session and verifies that the panel acknowledges each view in both languages.

Run `./preview.command PORT --test-battery` with a stable BAT voltage to check the launcher percentage and compare the **Device** voltage with the USB reading in both languages.

Run `./preview.command PORT --test-perf` to measure press feedback, page changes and four one-second drags in **All tools**. Timing starts with a scripted host input and ends at the panel acknowledgement. Finger sensing and physical panel appearance are checked separately on the display.

Run `./preview.command PORT --test-clock` to time a 30-second simulated Bluetooth scan and confirm that the display acknowledges the final frame.
