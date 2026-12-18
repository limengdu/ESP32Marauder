<div align="center">

<img src="pictures/xiao-c5/hero-banner.png" alt="ESP32 Marauder — Seeed Studio XIAO ESP32-C5 Pocket RF & Wireless Toolkit" width="100%" />

# ESP32 Marauder · Seeed Studio XIAO ESP32-C5 Edition

**A thumb-sized tri-radio RF analyzer &amp; wireless security toolkit for the Seeed Studio XIAO ESP32-C5 — pairing a 60 Hz 2.01&quot; touchscreen PocketJS firmware with a zero-install Web Serial desktop console.**

<p>
  <img src="https://img.shields.io/badge/Hardware-Seeed%20XIAO%20ESP32--C5-51e2af?style=flat-square&logo=espressif&logoColor=white" alt="Seeed Studio XIAO ESP32-C5" />
  <img src="https://img.shields.io/badge/Radios-Wi--Fi%206%20(2.4%2F5G)%20%7C%20BLE%205%20%7C%20802.15.4-51c8ff?style=flat-square" alt="Tri-Radio" />
  <img src="https://img.shields.io/badge/UI-PocketJS%20240%C3%97296%20%40%2060Hz-50e0e1?style=flat-square" alt="PocketJS 60Hz Touch UI" />
  <img src="https://img.shields.io/badge/Console-Web%20Serial%20(EN%20%2F%20%E4%B8%AD%E6%96%87)-ffb455?style=flat-square" alt="Web Serial Console" />
  <img src="https://img.shields.io/badge/SDK-ESP--IDF%206.1%20%2B%20Arduino-bb9cff?style=flat-square" alt="ESP-IDF 6.1" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-afbdcd?style=flat-square" alt="MIT License" /></a>
</p>

<p>
  <a href="#why-this-edition">Highlights</a> ·
  <a href="#handheld-touch-ui-pocketjs--240296--60-hz">Handheld UI</a> ·
  <a href="#desktop-web-console-xiao-control">Web Console</a> ·
  <a href="#system-architecture">Architecture</a> ·
  <a href="#hardware--wiring">Hardware &amp; Wiring</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#credits--license">Credits</a>
</p>

</div>

---

## Why This Edition

Most wireless field tools lock you into either a cramped serial terminal or a bulky laptop setup. Built specifically around the **Seeed Studio XIAO ESP32-C5** (240 MHz RISC-V, 8 MB Flash, 8 MB PSRAM), this repository turns a single postage-stamp microcontroller into a complete dual-mode RF workbench:

| Pillar | What You Get |
| :--- | :--- |
| **Tri-Radio ESP32-C5 Coverage** | Inspect **Dual-Band Wi-Fi 6** (2.4 GHz &amp; 5 GHz), **BLE 5.0**, and **IEEE 802.15.4** (Zigbee / Thread / Matter active Beacon scanning + live channel energy bars) from one board. |
| **60 Hz Standalone Handheld UI** | Wire a 2.01&quot; ST7789 + CST816D touch display and carry **15 standalone tools** in your pocket — driven by SPI DMA, spring physics, bilingual **EN / 简体中文** menus, and NVS persistence across reboots. |
| **Travel &amp; LAN Security** | Spot hotel/Airbnb **BLE anti-tracker beacons** (AirTag, Find My, Tile, SmartTag), audit your local subnet for **camera services &amp; RTSP/HTTP ports**, and capture Deauth / Multi-SSID / SAE alerts. |
| **Field-to-Desktop USB Sync** | Survey offline on battery, then plug into USB-C to import saved Wi-Fi scans, Signal Map points, security alerts, BLE sightings, and Zigbee PANs directly into **XIAO Control** for big-screen heatmaps and CSV/PNG export. |

---

## Handheld Touch UI (`PocketJS · 240×296 @ 60 Hz`)

Flash the standalone [PocketJS firmware](pocket-201/pocketjs/README.md) to run all 15 tools directly on the 2.01&quot; touchscreen without a host PC. Swipe horizontally across three launcher pages, pull down from the top for a live **Status** drawer (Wi-Fi link, USB RX/TX, RAM/PSRAM, LiPo percentage), or swipe up from the bottom for **Settings** (Language, Page Swipe distance, Scan Duration, Channel Hopping, Clock).

<p align="center">
  <img src="pictures/xiao-c5/handheld-launcher.png" alt="PocketJS 3-page bilingual launcher with 15 standalone wireless and network tools" width="100%" />
</p>

<p align="center">
  <img src="pictures/xiao-c5/handheld-features.png" alt="PocketJS standalone screens: Channel Congestion Radar, Active Zigbee 802.15.4 Scan, LAN Health Check, and BLE Anti-Tracker Sentinel" width="100%" />
</p>

### 15 Built-In Handheld Tools

| Category | Tool | Capabilities |
| :--- | :--- | :--- |
| **Wi-Fi &amp; Spectrum** | **Wi-Fi Scan** | Timed or manual 2.4G / 5G discovery with band filters, NVS-persisted results, target marking, per-AP station discovery, frame mix, and probe monitor. |
| | **Dual Band** | Sweeps both bands together, groups matching SSIDs side-by-side, and compares dBm delta against a saved baseline spot. |
| | **Clients** | Live station and probe-request monitor across all channels or locked to one target AP. |
| | **Channel** | Manual channel lock, auto-hop toggle, live packet rate sparkline, and **Congestion Radar** scoring 2.4 GHz (CH 1–13) and 5 GHz (CH 36–165). |
| | **Signal Map** | Interactive indoor (metre grid) and outdoor (GPS) survey map with pan/zoom and non-volatile point storage. |
| | **Signal (Foxhunt)** | Live RSSI tracker and bar meter for any scanned Wi-Fi AP or BLE device. |
| | **Motion (CSI)** | Real-time Wi-Fi Channel State Information motion sensing via passive listening or 60 s gateway self-test. |
| **802.15.4 &amp; BLE** | **Zigbee / 15.4** | Active IEEE 802.15.4 Beacon Request probing (`0x07`) + 2.4 GHz per-channel RF energy sweep (`CH 11–26`) with Wi-Fi overlap detection. |
| | **Bluetooth (BLE)** | Active/passive BLE scanner with vendor OUI lookup, Flipper/Skimmer signatures, and **Guard (Anti-Tracker Sentinel)** for persistent AirTag/Tile/SmartTag tracking. |
| **Security &amp; LAN** | **Alerts** | Monitors Deauth floods, Multi-SSID beacons, WPA3 SAE bursts, and Remote ID broadcasts — saved in NVS so alerts survive power cycles. |
| | **LAN Scan** | Discovers subnet hosts via ARP/ICMP, runs a 20-probe **Gateway Health** jitter/loss/DNS check, and audits open camera ports (`554`, `80`, `8080`, `8000`, `37777`). |
| | **Capture (PCAP)** | 512 KiB PSRAM ring buffer for Raw, Beacon, Probe, and Event (Deauth/EAPOL) captures with on-device inspection and USB `.pcap` export. |
| **System &amp; Logs** | **Saved Wi-Fi** | Stores up to 12 joined credentials and last link readings across power cycles with quick search and reconnect. |
| | **Event Log** | Dual-tab activity feed and live USB Serial console monitor (`STATUS`, `PING`, `EXPORT`, clock sync, GPS NMEA). |
| | **Device** | Displays live LiPo terminal voltage (`GPIO26`/`GPIO6` divider), charge estimate, free RAM/PSRAM, chip revision, and uptime. |

---

## Desktop Web Console (`XIAO Control`)

Plug your XIAO ESP32-C5 into Chrome or Edge over USB-C and open [`xiao-console/`](xiao-console/README.md). No browser extensions, Python packages, or serial drivers are required — Web Serial talks directly to either Marauder CLI firmware or PocketJS firmware.

<p align="center">
  <img src="pictures/xiao-c5/console-overview.png" alt="XIAO Control local Web Serial console showing basic command cards and integrated serial monitor" width="100%" />
</p>

### Indoor &amp; Outdoor Signal Strength Heatmap

Walk room to room holding the XIAO ESP32-C5 to build a spatial Wi-Fi or BLE coverage heatmap. Start at `(0, 0)`, tap the grid or enter GPS coordinates outdoors, and export either raw measurements (`.csv`) or a high-resolution heatmap snapshot (`.png`).

<p align="center">
  <img src="pictures/xiao-console/coverage.png" alt="Simulated indoor floor plan heatmap with 14 sampling points and −41 dBm peak reading" width="92%" />
</p>

### Dual-Band 2.4 GHz vs 5 GHz Survey

Run a synchronized sweep across both bands to compare matching SSIDs side-by-side. Save a reference spot in one room, move to another, and immediately see per-band gain or attenuation in parentheses.

<p align="center">
  <img src="pictures/xiao-console/dual-band.png" alt="Dual-band survey table comparing 2.4 GHz and 5 GHz reception against a saved baseline spot" width="92%" />
</p>

### Wi-Fi CSI Motion Sensing

Inspect multipath Channel State Information perturbations caused by movement between a router and the board — either passively (no password required) or using an automated 60-second gateway ping self-test with baseline calibration.

<p align="center">
  <img src="pictures/xiao-console/csi-self-test.png" alt="Recorded Wi-Fi CSI gateway self-test curve showing calibration phase and two motion peaks" width="92%" />
</p>

### Field-to-Desktop USB Sync &amp; Reports

After surveying on battery with the handheld firmware, connect over USB and click **Sync handheld data** under **Overview** (`#overview`). The `C5SYNC` stream imports field Wi-Fi networks, Signal Map coordinates, persistent NVS security alerts, BLE discoveries, and Zigbee/Thread PANs — ready for one-click **Wi-Fi / Map / Alerts / BLE / Zigbee CSV** exports.

<p align="center">
  <img src="pictures/xiao-c5/console-handheld-sync.png" alt="Handheld Data Sync and Reports panel populated with synced Wi-Fi, Signal Map, Security Alerts, BLE, and Zigbee records" width="92%" />
</p>

---

## System Architecture

```mermaid
flowchart LR
  subgraph MCU["Seeed Studio XIAO ESP32-C5 (240 MHz RISC-V · 8 MB Flash · 8 MB PSRAM)"]
    R1["Wi-Fi 6 Radio<br/>2.4 / 5 GHz + CSI"]
    R2["BLE 5 / NimBLE<br/>Tracker &amp; Skimmer Guard"]
    R3["IEEE 802.15.4<br/>Active Beacon + ED Sweep"]
    CORE["Firmware Core &amp; NVS<br/>Wi-Fi Creds · Map · Alerts · 512 KiB PCAP"]
    UI["PocketJS Engine (QuickJS + C DMA)<br/>240×296 SPI LCD + CST816D 60 Hz Touch"]
    R1 --> CORE
    R2 --> CORE
    R3 --> CORE
    CORE <--> UI
  end

  subgraph HOST["Desktop Browser (Chrome / Edge)"]
    WEB["XIAO Control (Web Serial)<br/>Heatmaps · Dual-Band · CSI · PCAP · C5SYNC CSV"]
  end

  CORE <-->|"USB-C Serial/JTAG (115200 bps)<br/>C5SYNC · PCAP · Clock T-Sync · NMEA GPS"| WEB
```

---

## Hardware &amp; Wiring

### Components

- **MCU**: [Seeed Studio XIAO ESP32-C5](https://wiki.seeedstudio.com/xiao_esp32c5_getting_started/) (8 MB Flash, 8 MB PSRAM)
- **Display + Touch (for standalone handheld firmware)**: 2.01&quot; **240×296 IPS LCD + Capacitive Touch** (`TK020F1131_PB`, `ST7789` SPI + `CST816D` I2C)
- **Cable &amp; Power**: USB-C data cable; optional single-cell 3.7 V LiPo connected to the XIAO `BAT+` / `BAT-` pads (read via the onboard voltage divider on `GPIO26` enable / `GPIO6` ADC)

<p align="center">
  <img src="pictures/xiao-c5/hardware-wiring.png" alt="Seeed Studio XIAO ESP32-C5 to TK020F1131_PB 2.01-inch ST7789 SPI and CST816D I2C wiring diagram" width="100%" />
</p>

### Display Pinout (`TK020F1131_PB` ↔ XIAO ESP32-C5)

| Display Signal | Interface | XIAO Pin | Purpose |
| :--- | :--- | :--- | :--- |
| `MOSI` | SPI Data | **D10** | ST7789 RGB565 DMA display data |
| `SCK` | SPI Clock | **D8** | ST7789 80 MHz SPI clock |
| `CS` | SPI Select | **D1** | Display chip select |
| `DC` | SPI Control | **D0** | Data / command register line |
| `SDA` | I2C Data | **D4** | CST816D capacitive touch data |
| `SCL` | I2C Clock | **D5** | CST816D capacitive touch clock |
| `3V3` | Power | **3V3** | Regulated 3.3 V rail |
| `GND` | Ground | **GND** | Common ground |

---

## Quick Start

### 1. Run the Web Console (Try Live or Without Hardware)

Start the local static server from the repository root and open it in desktop Chrome or Edge:

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory xiao-console
```

- **No hardware needed:** Open [`http://127.0.0.1:8765/?map=example#advanced`](http://127.0.0.1:8765/?map=example#advanced) to explore the simulated coverage heatmap, dual-band table, and 480×320 / 240×296 previews ([Pocket Simulator](xiao-console/pocket/index.html)).
- **Live USB session:** Connect your XIAO ESP32-C5 with a USB-C data cable, open [`http://127.0.0.1:8765/`](http://127.0.0.1:8765/), click **Connect device**, and select the board&apos;s serial port. See [xiao-console/README.md](xiao-console/README.md) for the complete desktop manual.

### 2. Build &amp; Flash the Handheld PocketJS Firmware (ESP-IDF 6.1)

Requires **ESP-IDF 6.1.1**, Python 3, Node.js, Bun, Playwright/Chromium, and a local CJK OpenType font:

```sh
get_idf
python3 pocket-201/pocketjs/build.py \
  --font /path/to/NotoSansCJKsc-Regular.otf \
  --bun /path/to/bun \
  --work /private/tmp/pocketjs-c5
```

Flash the generated partition table and application binary to your connected XIAO ESP32-C5 (`PORT`, e.g. `/dev/cu.usbmodem1201`), then run `sync.command` to synchronize local wall-clock time over USB:

```sh
esptool --chip esp32c5 -p PORT -b 460800 --after hard-reset write-flash \
  --flash-mode dio --flash-freq 80m --flash-size 8MB \
  0x8000 /private/tmp/pocketjs-c5/fw/build/partition_table/partition-table.bin \
  0x10000 /private/tmp/pocketjs-c5/fw/build/pocketjs_c5.bin

./pocket-201/pocketjs/sync.command
```

Full build, host unit-test, and restore details live in [pocket-201/pocketjs/README.md](pocket-201/pocketjs/README.md).

### 3. Build Classic Marauder Arduino Firmware (Headless / USB Console Only)

If you use the XIAO ESP32-C5 headless over USB without the 2.01&quot; touchscreen, select `XIAO_ESP32C5` with Arduino-ESP32 `3.3.4`, 8 MB Flash, and USB CDC on boot. Reference the [firmware entry point](esp32_marauder/esp32_marauder.ino) and the `Seeed XIAO ESP32-C5` job in [`.github/workflows/build_parallel.yml`](.github/workflows/build_parallel.yml).

---

<details>
<summary><strong>Repository Layout (Click to expand)</strong></summary>

```text
ESP32Marauder/
├── README.md                      # You are here
├── esp32_marauder/                # Arduino-ESP32 headless Marauder firmware (XIAO ESP32-C5 target)
├── pocket-201/
│   ├── README.md                  # 2.01" display hardware mapping & USB frame bridge
│   └── pocketjs/                  # Standalone 60 Hz ESP-IDF 6.1 + PocketJS handheld firmware
│       ├── app/                   # SolidJS launcher, canvas layouts, bilingual catalog & keymap
│       ├── main/                  # ESP-IDF C subsystems (Wi-Fi, CSI, NimBLE, 802.15.4, LAN, NVS, SPI DMA)
│       ├── build.py               # Stages build, bakes glyphs/atlas, runs controls.test.ts & idf.py build
│       └── sync.command           # One-click macOS USB wall-clock synchronizer
├── xiao-console/                  # Zero-install Chrome/Edge Web Serial console (EN / 简体中文)
│   ├── app.js / signal-map.js     # Serial parser, CSI plotter, heatmaps & C5SYNC CSV/PNG exports
│   └── pocket/                    # Standalone browser simulator for the 240×296 handheld UI
└── pictures/
    ├── xiao-c5/                   # Handheld launcher, feature views, wiring diagram & USB sync captures
    └── xiao-console/              # Coverage heatmap, dual-band table & CSI self-test captures
```

</details>

---

## Responsible Use

Use scanning, packet capture, LAN port auditing, and Wi-Fi / BLE / 802.15.4 diagnostics strictly on networks, rooms, and equipment you own or have explicit authorization to test.

## Credits &amp; License

- **Hardware Platform:** [Seeed Studio XIAO ESP32-C5](https://wiki.seeedstudio.com/xiao_esp32c5_getting_started/)
- **Upstream Foundation:** Builds on [JustCallMeKoko&apos;s ESP32 Marauder](https://github.com/justcallmekoko/ESP32Marauder) ([Upstream Wiki](https://github.com/justcallmekoko/ESP32Marauder/wiki))
- **License:** Released under the [MIT License](LICENSE)
