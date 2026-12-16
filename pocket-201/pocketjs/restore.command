#!/bin/zsh -f
set -eu
cd -- "${0:A:h}"
if [[ -z "${IDF_PYTHON_ENV_PATH:-}" ]]; then
    exec /bin/zsh -ic 'get_idf && idf.py --version && exec ./restore.command "$@"' restore "$@"
fi
export PATH="$IDF_PYTHON_ENV_PATH/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd ../.local/restore/03a9f9f
shasum -a 256 -c SHA256SUMS
port=$(python -c 'from serial.tools.list_ports import comports
ports = [p.device for p in comports() if (p.vid, p.pid) == (0x303a, 0x1001)
         and (p.serial_number or "").upper() == "D0:CF:13:E2:22:68"]
if len(ports) != 1:
    raise SystemExit("Connect the original XIAO ESP32-C5 with a USB data cable.")
print(ports[0])')
if lsof "$port" >/dev/null; then
    echo "Close the active preview or serial monitor first."
    exit 1
fi
if [[ "${1:-}" == "--check" ]]; then
    echo "Verified the archive and board on $port"
    exit 0
fi
[[ $# == 0 ]] || exit 2
python -m esptool --chip esp32c5 -p "$port" -b 460800 --before default-reset --after hard-reset \
    write-flash --flash-mode dio --flash-freq 80m --flash-size 8MB \
    0x8000 partition-table.bin 0x10000 pocket_201.bin
cd ../../..
exec ./preview.command "$port"
