"""Build from a space-free temporary source directory for the ESP-IDF toolchain."""

import argparse
import shutil
import subprocess
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument("--work", type=Path)
options = parser.parse_args()
work = options.work or Path(tempfile.mkdtemp(prefix="pocket-201-"))
work.mkdir(exist_ok=True)
for name in ("CMakeLists.txt", "sdkconfig.defaults"):
    shutil.copy2(root / name, work / name)
shutil.copytree(root / "main", work / "main", dirs_exist_ok=True)
print("Build directory:", work, flush=True)
subprocess.run(["idf.py", "build"], cwd=work, check=True)
