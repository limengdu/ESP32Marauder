# XIAO Control

A local browser console for XIAO ESP32-C5 boards running ESP32 Marauder. Use the top bar to switch between English and Simplified Chinese. The browser remembers the language, monitor proportions and font size when site storage is available.

## Run

From the repository root:

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory xiao-console
```

Open <http://127.0.0.1:8765/> in Chrome or Edge. Click **Connect device** and select the board's serial port. A previously authorized port is reused when exactly one matching port is available. The console identifies the firmware, checks GPS availability and retrieves the board's existing Wi-Fi and Bluetooth results after connecting.

To stop a foreground preview server, press `Ctrl+C` in its terminal.

## 2.01-inch portrait preview

Open [the standalone simulator](pocket/index.html) in a browser, or run the following command from the repository root and open <http://127.0.0.1:8201/>. The preview uses a fixed 240 × 296 layout with an estimated 70 px corner radius. Click the zoom percentage for a 1:1 pixel view. The [panel output](http://127.0.0.1:8201/?screen) sends the full rectangular pixel area to the physical display.

```sh
python3 -m http.server 8201 --bind 127.0.0.1 --directory xiao-console/pocket
```

Swipe or drag across the launcher to switch pages. Tap **All tools** for the full directory. Scroll vertically within a tool, swipe right to return, or press the orange side key to go home. The keyboard also supports the arrow keys, Escape and Home. Tap the timer to reopen an active task. **Device** switches the language and simulation speed. Timers run in real time (1×) by default. The timer shows the multiplier when you select 5× or 10×.

For the physical 2.01-inch touchscreen, use the [XIAO USB display bridge](../pocket-201/README.md). It reuses the standalone simulator in a dedicated offline browser session on the Mac. The launcher shows a voltage-based charge estimate (≈) and **Device** shows the measured BAT terminal voltage. Both show `—` when that reading is unavailable.

The preview models the 43 operation cards, result views, monitor, signal map and capture workflow with local samples. The desktop console handles live devices. Use dummy input for join forms. CSV and log downloads contain demo readings. PCAP downloads contain synthetic records using LINKTYPE_USER0. **Signal map → My survey** keeps measurements per target and coordinate system in browser storage. The map menu opens target selection, coordinates, history, CSV export and clearing. Reset restores session samples and retains saved points.

Run `python3 tools/build_pocket_preview.py` after changing the files under `pocket/` or the shared operation catalog, translations, map example or signal renderer. The resulting `pocket/index.html` includes all preview resources for offline use.

## 3.5-inch landscape layout

At 480×320, the same console opens one tool at a time. Use the five tabs to open basic commands, Wi-Fi results, advanced tools, device overview, or the serial monitor. Tap a tool group to open it and tap its top tab to return to the directory. Device overview includes the language selector and USB connection controls.

Open the [standalone 480×320 preview](../c5-handheld-preview.html) locally to browse the menus and the built-in heatmap example. Run `python3 tools/build_handheld_preview.py` from the repository root to refresh that file after changing the console. Live operations require the board and a browser with Web Serial. The [handheld hardware design](../D1_3.5寸手持控制台.md) maps the same tools to the standalone display, storage and GPS.

## Basic commands

Set the options in a card, review its description and displayed command, and click **Run operation**. Each card covers one device operation. Scan and observation cards include a **Scan duration** selector (`15 s`–`300 s`, or **Until stopped**). Timed scans automatically send `stopscan` and load results when the countdown ends, and **Stop task** in the monitor stops any task early.

- **Wi-Fi observation** covers access points, associated stations, probe requests, raw frame statistics and packet counts.
- **Results and selection** reads the firmware lists and details, toggles access-point selection for packet counts, and clears the chosen device list after confirmation.
- **Channel controls** read or change the configured channel and toggle channel hopping.
- **Bluetooth** starts discovery and reads device results. The result table exports to CSV.
- **Device controls** reads device information and settings. **Check serial connection** confirms that the firmware answers. **Stop task** confirms the board has stopped if the task status is uncertain.

## Advanced tools

The advanced page keeps the connection, result lists and serial monitor from the basic page.

- **Signal strength map** records how strongly the board receives your access point or BLE advertiser at each position. Choose the radio, click **Start listening**, and select the address. Bring the board to each stop, enter its position and click **Record this spot**. Hold still until a new broadcast from that address arrives. Indoor coordinates use metres east and north of a fixed origin such as the doorway. Start at (0, 0), then click the grid at each new position or enter the coordinates. Two locations show an estimated signal profile along the connecting line; three or more non-collinear sites reveal a shaded coverage area inside the measured boundary. The map automatically fits the recorded positions and labels the distance per grid square. Entering an indoor position beyond the current view brings it into view before recording. The colour scale runs from the weakest to the strongest of the latest readings at each location for the selected radio address and coordinate system. Equal readings use a single colour. Select a marker for its latest reading. **Heatmap example** shows a simulated survey on an example floor plan and is available before connecting a board. For outdoor surveys enter WGS84 longitude and latitude or use browser location with the computer beside the board. Browser fixes include their reported accuracy in the CSV. Wi-Fi uses `sniffbeacon`; BLE requires XIAO ESP32-C5 firmware with the receive-only `blesurvey` command. A device that rotates its BLE address appears as a new target. The offline map, measurement table, CSV export and clear action apply to the selected address and coordinate system. Saved points remain available in the same browser and local server origin after reconnecting or refreshing.
- **Dual-band survey** enables channel hopping for the survey, supports timed auto-stop or manual stop, and restores the prior setting when it stops. The page then groups networks by name and shows the 2.4 GHz and 5 GHz signal, channel, and the stronger band together. **Save this spot** keeps the current signals so the next survey can show the change in parentheses. The 2.4 GHz and 5 GHz links open the full result tables.
- **Motion sensing (CSI)** listens to an access point you own. In **Start motion sensing**, select a measured access point, enter its name, or enter the router's radio address (BSSID) and channel. These passive options work without joining Wi-Fi or entering a password, including on hidden networks. For a name shared by several access points, select the intended BSSID from the list. Firmware supporting `csimotion connected` also lets you use the board's existing connection or explicitly join a network to identify its radio. Only the join option shows a password field. Leave it blank for open Wi-Fi. Keep another device on that access point playing or downloading, and keep the board still for about 30 seconds. On XIAO ESP32-C5, the console reports when the router is in range but all observed frames use 802.11b. These frames carry no CSI. The console distinguishes channel-wide CSI from CSI attributed to the selected transmitter. For an active download, verify the client's BSSID and channel in the router's connected devices list. A sample rate above 0 means samples are arriving; the chart then draws usable scores from 0 to 100 and leaves a gap when a reading has no usable score. The state reads Calibrating, Still, Possible motion, Motion detected, or Not enough data. The calibration percentage is the elapsed timer, while a score appears only after the firmware has a usable baseline. Point at the chart to read one sample, and use **Stop sensing** to end the session.
  - For a **Gateway self-test (60 seconds)**, select a measured network, then choose this sensing mode in the same card. **Scan nearby Wi-Fi** listens for beacons for 30 seconds and refreshes the picker. Both modes use the selected BSSID and channel, including for live results without a firmware index. If a hidden network's name is unknown, enter just its saved SSID for the gateway test. Manual address and channel entry is also available. The console verifies the radio address and channel and sends `csimotion selftest <AP index> "<SSID>"`, including when it reuses an AP entry. The board reads its saved credentials locally. Allow about 12 seconds to connect. Once sensing starts, the board sends ordinary pings only to the DHCP gateway, at most five per second for about 60 seconds. Keep still for the first 30 seconds of calibration, then walk between the board and router. On `CSI self-test complete` the board stops and the console returns to idle with the last curve visible. On `CSI self-test failed:` the console shows the firmware reason and enables another attempt.
- **Wi-Fi join & LAN** shows the live **Board Wi-Fi status** (state, SSID, IP address, gateway, netmask, **Check status**, and **Disconnect Wi-Fi**), connects the board to your own Wi-Fi network, and runs local host discovery. Confirm you are authorized to inspect the connected network, pick a scanned network or enter a Wi-Fi name (SSID) and password directly in **Connect & save Wi-Fi** (using `join -a <index> -p <password>`, registering an unscanned SSID with `add -a` first when needed) to store credentials on the board (up to 5 profiles) or reuse **Join saved Wi-Fi** (`join -s`), then run ARP or Ping discovery, stop the scan with **Stop LAN scan**, and view the discovered host list in the summary panel and serial monitor.
- **Wireless detectors** support timed durations or continuous listening until stopped, reporting observed disconnect and negotiation frames, access-point and Bluetooth broadcast signatures, and received Remote ID broadcasts in the monitor. Treat a matching signature as an observation to verify on your equipment.
- **Wi-Fi signal finder** shows the latest signal reading for a selected access point. Use it with your own equipment and compare readings as you move the board.
- **USB packet capture** saves a local PCAP file. Scan for networks, choose your own network, set a duration, and start a capture. Use **Stop task** to finish early, then **Download PCAP**. Packet count mode focuses on the selected network. The other modes record frames on that network's channel.
- **GPS** shows fix status and supports live readings with an external GPS module.

Capture data is transferred over USB and held in the browser, up to 32 MiB per capture. Download it before starting a new capture or closing the page. The console temporarily adjusts PCAP saving and channel hopping, then restores the original settings after stopping. If the connection is interrupted, check those settings after reconnecting.

## Wi-Fi results

Choose a **Scan duration** (`15 s`–`300 s`, or **Until stopped**) beside **Start scan** to discover nearby access points and stations. Timed scans automatically stop when the countdown finishes and read the board's list and details; **Stop and show results** ends a scan early and reads results immediately. **Read device results** refreshes the table at any time while the device is idle. Search by name or address, filter by frequency band, sort by signal strength, or click **View** for details. **Export CSV** downloads the current network list.

Association counts show records observed during scanning. Per-network station-address lists show unicast devices.

## Serial monitor

The serial monitor stays beside the workspace on wide screens and below it on narrow screens. Drag the divider to resize it, or use the arrow keys when the divider has focus. Use **Command input** or `Ctrl+Backquote` (`Command+Backquote` on Mac) to focus the monitor.

The monitor accepts commands supported by the command cards. Use the cards for clear-list confirmation and packaged operations. The up and down arrow keys browse the last 100 manually sent commands. The toolbar provides automatic scrolling, output filters, font-size controls, log export, clear and **Stop task**. The latest 5,000 lines are retained for the page session.

The console waits for a response before sending the next command. Operation timeouts show in the workspace. The interface follows the selected language, and raw command output stays in its original form.

## Files

- `index.html` and `style.css` define the workspace, cards and result tables.
- `functions.js` defines operation cards, their parameters and availability.
- `app.js` handles serial connection, task state, result parsing and downloads.
- `capture.js` and `pcap.js` handle capture controls and USB capture data.
- `monitor.js` handles monitor proportions, output controls and preferences.
- `en.json` and `zh-CN.json` provide matching interface messages.
