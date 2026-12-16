#!/bin/zsh -f
set -eu
cd -- "${0:A:h}"
if [[ -z "${IDF_PYTHON_ENV_PATH:-}" ]]; then
    exec /bin/zsh -ic 'get_idf && idf.py --version && exec ./sync.command'
fi
"$IDF_PYTHON_ENV_PATH/bin/python" - <<'PY'
import fcntl
import os
import select
import termios
import time
import tty
from serial.tools.list_ports import comports

ports = [p.device for p in comports() if (p.vid, p.pid) == (0x303a, 0x1001)
         and (p.serial_number or "").upper() == "D0:CF:13:E2:22:68"]
if len(ports) != 1:
    raise SystemExit("Connect the original XIAO ESP32-C5 with a USB data cable.")

# The USB console shares its modem control lines with the board reset circuit.
fd = os.open(ports[0], os.O_RDWR | os.O_NONBLOCK | os.O_NOCTTY)
try:
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    tty.setraw(fd, termios.TCSANOW)
    attrs = termios.tcgetattr(fd)
    attrs[2] &= ~termios.HUPCL
    attrs[4] = attrs[5] = termios.B115200
    termios.tcsetattr(fd, termios.TCSANOW, attrs)
    termios.tcflush(fd, termios.TCIFLUSH)
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        stamp = time.localtime()
        reply = time.strftime("C5 clock %H:%M:%S", stamp).encode()
        os.write(fd, time.strftime("T%H%M%S\n", stamp).encode())
        until = time.monotonic() + 1
        data = b""
        while time.monotonic() < until:
            if select.select([fd], [], [], 0.25)[0]:
                data += os.read(fd, 4096)
                if reply in data:
                    print(reply.decode())
                    raise SystemExit(0)
finally:
    os.close(fd)
raise SystemExit("Clock acknowledgement timed out.")
PY
