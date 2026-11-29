import argparse
import json
import re
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import serial


def read_device_config():
    config = Path(__file__).with_name("include").joinpath("rental_config.h").read_text(encoding="utf-8")
    fields = {}
    for name in ("DEVICE_ID", "DEVICE_TOKEN"):
        match = re.search(rf'\b{name}\[\]\s*=\s*"([^"]+)"', config)
        if not match or match[1].startswith("PASTE_"):
            raise ValueError(f"Configure {name} in rental_config.h")
        fields[name] = match[1]
    return fields


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("port", default="COM3", nargs="?")
    args = parser.parse_args()
    config = read_device_config()
    port = serial.Serial(baudrate=115200, timeout=0.5, write_timeout=1)
    port.dtr = False
    port.rts = False
    port.port = args.port
    last_status = None
    last_boot = None
    last_unlocked = None
    with port:
        print(f"USB sync on {args.port}", flush=True)
        while True:
            line = port.readline(1024)
            try:
                report = json.loads(line)
            except ValueError:
                continue
            if not isinstance(report, dict) or not re.fullmatch(r"[a-f0-9]{16}", str(report.get("bootId", ""))):
                continue
            if report["bootId"] != last_boot:
                print(f"{time.strftime('%H:%M:%S')} ESP32 boot session changed", flush=True)
                last_boot = report["bootId"]
            if report.get("unlocked") != last_unlocked:
                last_unlocked = report.get("unlocked")
                print(f"{time.strftime('%H:%M:%S')} unlock signal={last_unlocked}", flush=True)
            request = Request(
                "http://127.0.0.1:3000/api/locks/device/sync",
                data=json.dumps(report).encode(),
                headers={"Content-Type": "application/json", "X-Device-Id": config["DEVICE_ID"], "X-Device-Token": config["DEVICE_TOKEN"]},
                method="POST",
            )
            started = time.monotonic()
            try:
                with urlopen(request, timeout=2) as response:
                    reply = json.load(response)
                status = "Connected"
                if last_status != status:
                    print(status, flush=True)
                command = reply.get("command")
                if command:
                    command["ttlMs"] -= int((time.monotonic() - started) * 1000)
                    if command["ttlMs"] > 0:
                        port.write((json.dumps({"bootId": report["bootId"], "command": command}, separators=(",", ":")) + "\n").encode())
            except (HTTPError, URLError, TimeoutError, ValueError) as error:
                status = f"Sync error: {error}"
                if last_status != status:
                    print(status, flush=True)
            last_status = status


if __name__ == "__main__":
    main()