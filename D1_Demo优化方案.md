# D1 产品与工程优化方案：XIAO ESP32-C5 双频网络诊断台与免焊便携套件

> **战略依据**：[XIAO_C5_流量诊断与破局增长指导纲领.md](../XIAO_C5_流量诊断与破局增长指导纲领.md) 第三章第 1 节  
> **现有工程基座**：[README.md](README.md) · [xiao-console/](xiao-console/) · [esp32_marauder/configs.h](esp32_marauder/configs.h)

---

## 1. 现有基础盘点与升级目标

当前仓库已完成核心固件适配与中英双语浏览器控制台（`xiao-console`）：
- **固件层**：已注册 `XIAO_ESP32_C5` 目标（8 MB Flash、PSRAM 启用、2.4G/5G 双频扫描、BLE `blesurvey` 广播测绘、CSI 动作检测与网关自测、`GPIO27` 黄灯状态指示、`GPIO11/12` 外接 GPS 支持），并纳入 `installer/targets.json` 与 CI 自动构建矩阵。
- **前端层**：已完成双频同名网络信号对比、室内外 Wi‑Fi/BLE 覆盖热力图（含离线示例）、免密 CSI 动作曲线、局域网 ARP/Ping 主机盘点、无人机 Remote ID 广播接收及 32 MiB USB `.pcap` 文件导出（直通 Wireshark）。

在此底座上，围绕**降低新手首次上手门槛、补齐脱离电脑长线的 XIAO 专属免焊形态、强化 5 GHz 购买说服力与社交晒图传播力**四个维度实施增量升级，总开发量约 **3 个工作日**。

---

## 2. 四项增量工程设计规范

### 2.1 一站式在线门户：把「一键刷固件」与「在线控制台」合并部署（0.5 天）

- **部署架构**：通过 GitHub Actions 将纯静态目录 `xiao-console/` 直接发布至 GitHub Pages（`https://<org>.github.io/<repo>/`）。桌面端 Chrome / Edge 在 HTTPS 域名下原生支持 Web Serial API，用户无需克隆仓库或启动本地 `python3 -m http.server`。
- **顶栏设备卡交互升级（`xiao-console/index.html`）**：
  - 在「连接设备（Connect device）」按钮左侧新增次级按钮 **`⚡ 首次使用：刷入固件（Flash firmware）`**。
  - 点击后弹出轻量模态框，内嵌 `esp-web-tools` 安装组件，直接挂载 CI 产出的 `seeed-xiao-esp32-c5` 固件清单（校验 `chipFamily: "ESP32-C5"`，支持全新板完整烧录与保留配置的升级烧录）。
  - 烧录完成后自动提示用户点击「连接设备」进入实时巡检，形成「拆盒插 USB → 1 分钟刷入 → 立即测绘」单网页闭环。

### 2.2 两种脱离电脑 USB 长线的 XIAO 免焊便携形态（1.5 天）

#### 形态 A：钥匙扣锂电 + 手机浏览器无线巡检（BLE NUS + Web Bluetooth）
适配「XIAO ESP32-C5 裸板 + 标配双频 FPC 天线 + 200 mAh 锂电池」拇指便携形态，解决端着笔记本电脑拖 USB 线在全屋走动测热力图的不便：
- **固件侧（`XIAO_ESP32_C5`）**：注册标准 Nordic UART Service（UUID `6E400001-B5A3-F393-E0A9-E50E24DCCA9E`），当 USB 串口未激活主机连接时开启 BLE 广播 `XIAO-C5-Diag`；将命令输入与文本结果流在 USB CDC 与 BLE NUS 之间双向桥接（执行主动 BLE 扫描任务期间临时挂起 NUS 通知并在扫描结束后推送汇总；32 MiB 原始 PCAP 大流量抓包仍限定走高速 USB 连接）。
- **前端侧（`xiao-console/app.js`）**：将串口读写层抽象为统一 `Transport` 接口（`UsbSerialTransport` 与 `WebBluetoothTransport`）。在安卓手机 Chrome 或桌面端 Chrome 打开 GitHub Pages 控制台时，用户点击「蓝牙无线连接」即可手持手机在各房间走动打点，实时生成全屋 2.4G / 5G 覆盖热力图。

#### 形态 B：免焊直插 Seeed Studio XIAO Expansion Board 独立巡检套件
新增编译目标 `XIAO_ESP32_C5_EXPANSION`，预焊排针版 XIAO ESP32-C5 直接扣入官方扩展底板即可获得屏幕、按键、蜂鸣器、MicroSD 卡槽与 Grove GPS 接口，带动官方高毛利配件组合销售：

| 扩展底板外设 | XIAO 排针 | ESP32-C5 GPIO | 功能定义 |
| --- | --- | --- | --- |
| `0.96"` `SSD1306` OLED (`128×64`) | `D4` (SDA) / `D5` (SCL) | `GPIO23` / `GPIO24` | I²C (`0x3C`) 实时显示双频网络数、信道拥堵度、抓包计数与 GPS 卫星数 |
| 用户按键（低电平有效） | `D1` | `GPIO0` | 短按切换 OLED 页面（概览 / 2.4G&5G 计数 / SD 抓包 / GPS 状态）；长按启停离线抓包 |
| 无源蜂鸣器 | `D3` | `GPIO7` | `LEDC` PWM 驱动：收到无人机 5G Remote ID 广播或测点记录完成时发出短促提示音 |
| MicroSD 卡槽 | `D2`(CS) + `D8/D9/D10` | `GPIO25` + `GPIO8/9/10` | 离线保存标准 `.pcap` 抓包文件与带经纬度的双频巡检日志 |
| Grove UART 座 | `D6`(TX) / `D7`(RX) | `GPIO11` / `GPIO12` | 与现有 `GPS_RX=11 / GPS_TX=12` 定义完全一致，免改线直插 Grove GPS 模块 |
| JST 2.0 锂电池座 | 板载电源链路 | `GPIO26`(使能) + `GPIO6`(ADC) | 独立供电续航与电池电压百分比显示 |

### 2.3 「双频巡检」新增信道拥堵分布图与空闲 5G 信道推荐（0.5 天，纯前端）

解决近距离下 2.4 GHz 的单点信号强度读数（dBm）高于 5 GHz 时，初级用户误以为无需使用 5 GHz 的认知偏差：
- **数据源**：直接复用 `Dual-band survey` 已采集到的全量周边接入点列表（`channel` 与 `rssi`），无需改动固件指令。
- **可视化组件（插入 `#advanced-bands` 顶部）**：
  - **左图（2.4 GHz 信道 `1–14` 拥堵条形图）**：按信道统计周边 AP 数量及强信号（`> -75 dBm`）重叠度，考虑 20 MHz 跨 4 信道邻频干扰权重，高拥堵信道标琥珀/红色。
  - **右图（5 GHz 信道 `36–64`、`149–165` 分布条形图）**：直观展示独立 20 MHz 洁净信道分布，空闲信道标翠绿色。
  - **智能诊断横幅**：自动生成一行结论摘要（例如：`当前位置 2.4 GHz 信道 6 重叠了 14 个无线网络；5 GHz 信道 149 仅有 1 个网络，推荐高吞吐设备优先接入 5 GHz`），中英文词条同步写入 `zh-CN.json` 与 `en.json`。

### 2.4 热力图本地户型底图垫入与首屏双频天线指引（0.5 天）

- **户型底图垫入（`xiao-console/signal-map.js` & `signal-plot.js`）**：
  - 在「信号强度地图」控制栏增加 **`🖼 导入户型底图`**（`<input type="file" accept="image/*">`，纯浏览器内存 `URL.createObjectURL` 渲染于热力插值层下方，可调底图透明度 `20%–80%` 与两点标尺校准米数，绝不上传网络）及 **`📷 导出带底图 PNG`** 按钮，方便用户直接输出自家全屋 2.4G vs 5G 信号对比长图用于社区分享。
- **首屏天线装机指引（`README.md` & 设备连接卡片）**：
  - 在 `README.md` 首屏连接步骤及网页未连接状态提示栏醒目注明：**「XIAO ESP32-C5 无板载 PCB 天线，上电前请扣紧包装内标配的双频 `FPC Antenna A-01` 天线（支持 2.4 GHz 与 5 GHz），确保 5 GHz 频段获得正常收发灵敏度。」**

---

## 3. 实施排期与验收标准

| 阶段 | 工作内容 | 涉及路径 | 验收通过标准 |
| --- | --- | --- | --- |
| **第 1 步（0.5 天）** | 信道拥堵分布图、户型底图导入与 PNG 导出、天线提示文案 | `xiao-console/`、`README.md` | 双频巡检后正确渲染两频段信道柱状图与空闲信道建议；导入户型图打点后可一键导出高清合成 PNG |
| **第 2 步（0.5 天）** | GitHub Pages 自动发布工作流 + 顶栏 `esp-web-tools` 一键刷机弹窗 | `.github/workflows/`、`xiao-console/` | 全新裸板在 Chrome 打开线上页面，3 分钟内完成刷机并直接连入控制台读取扫描结果 |
| **第 3 步（1.0 天）** | 固件 BLE NUS 串口桥接 + 前端 `WebBluetoothTransport` 适配 | `esp32_marauder/`、`xiao-console/app.js` | 拔掉 USB 仅接锂电池，使用安卓手机 Chrome 蓝牙连接开发板完成 3 个房间测点记录与热力图绘制 |
| **第 4 步（1.0 天）** | `XIAO_ESP32_C5_EXPANSION` 扩展底板目标适配与硬件单测 | `esp32_marauder/configs.h`、`tools/` | 插上 XIAO Expansion Board 后 OLED 正常显示四页状态，按键可启停抓包并在 MicroSD 卡生成有效 `.pcap` 文件 |
