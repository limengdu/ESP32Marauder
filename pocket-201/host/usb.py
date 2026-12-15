"""Pipe preview pixels and touch events through one USB serial device."""

import os
import select
import sys
import time

import serial
from serial.tools import list_ports


def pipe(port):
    with serial.Serial(port, 115200, timeout=0, write_timeout=1, exclusive=True) as device:
        os.write(1, b"USB OPEN\n")
        while True:
            ready, _, _ = select.select([0, device.fileno()], [], [], 1)
            if device.fileno() in ready:
                data = device.read(4096)
                if not data:
                    raise serial.SerialException("USB disconnected")
                os.write(1, data)
            if 0 in ready:
                data = os.read(0, 8192)
                if not data:
                    return
                device.write(data)


if __name__ == "__main__":
    port = sys.argv[1]
    while True:
        try:
            if any(p.device == port and p.vid == 0x303A for p in list_ports.comports()):
                pipe(port)
                break
        except (OSError, serial.SerialException) as error:
            print("USB CLOSED", str(error), flush=True)
        if select.select([0], [], [], 0.6)[0] and not os.read(0, 8192):
            break
