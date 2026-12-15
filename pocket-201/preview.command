#!/bin/zsh -f
set -eu
cd -- "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if [[ -n "${IDF_PYTHON_ENV_PATH:-}" ]]; then
    export PYTHON="$IDF_PYTHON_ENV_PATH/bin/python"
else
    for candidate in "$HOME"/.espressif/python_env/idf6.1_py*_env/bin/python(N); do
        if "$candidate" -c 'import serial' 2>/dev/null; then
            export PYTHON="$candidate"
            break
        fi
    done
fi
export PYTHON="${PYTHON:-python3}"
port="${1:-}"
if [[ -z "$port" ]]; then
    port=$("$PYTHON" -c 'from serial.tools.list_ports import comports
ports = [p.device for p in comports() if (p.vid,p.pid)==(0x303a,0x1001)]
if len(ports) != 1:
    raise SystemExit("Connect one ESP32 USB JTAG board or specify a serial port.")
print(ports[0])')
fi
exec node host/preview.cjs "$port" "${@:2}"
