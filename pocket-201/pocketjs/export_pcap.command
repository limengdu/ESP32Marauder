#!/bin/zsh -f
set -eu
out_path="${1:-}"
exec /usr/bin/env python3 - "$out_path" <<'PY'
import glob
import os
import select
import struct
import sys
import termios
import time
import tty

BEGIN = b"[BUF/BEGIN]"
CLOSE = b"[BUF/CLOSE]"

ports = sorted(glob.glob("/dev/cu.usbmodem*"))
if not ports:
    raise SystemExit("Connect XIAO ESP32-C5 with a USB data cable.")

out_arg = sys.argv[1].strip() if len(sys.argv) > 1 else ""
out_path = out_arg or os.path.expanduser(
    time.strftime("~/Desktop/xiao-capture-%Y%m%d-%H%M%S.pcap", time.localtime())
)

fd = os.open(ports[0], os.O_RDWR | os.O_NONBLOCK | os.O_NOCTTY)
try:
    tty.setraw(fd, termios.TCSANOW)
    attrs = termios.tcgetattr(fd)
    attrs[2] &= ~termios.HUPCL
    attrs[4] = attrs[5] = termios.B115200
    termios.tcsetattr(fd, termios.TCSANOW, attrs)
    termios.tcflush(fd, termios.TCIFLUSH)

    os.write(fd, b"PCAP\n")
    buf = bytearray()
    deadline = time.monotonic() + 15.0
    payload = None

    while time.monotonic() < deadline:
        if select.select([fd], [], [], 0.2)[0]:
            chunk = os.read(fd, 16384)
            if not chunk:
                continue
            buf.extend(chunk)
            start = buf.find(BEGIN)
            if start >= 0:
                body_start = start + len(BEGIN)
                if len(buf) >= body_start + 24:
                    # Walk fixed-length PCAP records so marker bytes inside packets never split early.
                    pos = body_start + 24
                    ok = True
                    while True:
                        if pos + len(CLOSE) <= len(buf) and buf[pos : pos + len(CLOSE)] == CLOSE:
                            payload = bytes(buf[body_start:pos])
                            break
                        if pos + 16 > len(buf):
                            ok = False
                            break
                        _, _, incl_len, orig_len = struct.unpack_from("<IIII", buf, pos)
                        if incl_len == 0 or incl_len > 65535 or incl_len != orig_len:
                            raise SystemExit(f"Corrupt PCAP record header: incl={incl_len} orig={orig_len}")
                        if pos + 16 + incl_len > len(buf):
                            ok = False
                            break
                        pos += 16 + incl_len
                    if payload is not None and ok:
                        break
            elif b"C5 CAP export err" in buf:
                raise SystemExit("Board reported capture buffer empty or unavailable.")
finally:
    os.close(fd)

if payload is None or len(payload) < 24:
    raise SystemExit("Timed out waiting for PCAP block (capture packets on board first).")

magic, vmaj, vmin, _, _, snaplen, linktype = struct.unpack_from("<IHHIIII", payload, 0)
if magic != 0xA1B2C3D4 or vmaj != 2 or vmin != 4 or linktype != 105:
    raise SystemExit(f"Unexpected PCAP header: magic=0x{magic:08x} v{vmaj}.{vmin} dlt={linktype}")

pkts = 0
pos = 24
while pos + 16 <= len(payload):
    _, _, incl_len, _ = struct.unpack_from("<IIII", payload, pos)
    if pos + 16 + incl_len > len(payload):
        raise SystemExit("Truncated trailing PCAP packet.")
    pkts += 1
    pos += 16 + incl_len

os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
with open(out_path, "wb") as f:
    f.write(payload)

print(f"Saved {pkts} packets ({len(payload)} bytes, snaplen={snaplen}) -> {out_path}")
PY
