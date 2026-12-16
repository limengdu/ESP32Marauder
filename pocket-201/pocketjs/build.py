"""Stage the PocketJS SDK, UI and ESP32-C5 application in a dedicated build tree."""

import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
RELEASE = "https://github.com/pocket-nexus/pocketjs/releases/download/v0.17.0/"
ARCHIVES = {
    "runtime": ("pocket-sdk-riscv32imac-unknown-none-elf.tar.gz",
                "745edde499f35608b1cb24594640787c4290567e13121da99ad16b4670e6f5b0"),
    "upstream": ("pocketjs-0.17.0.tar.gz",
                 "2a93c35b670c76af903826c42bfa0b5fb7e7cb42f99ef902f79271fa919f1170"),
}


def run(*args, cwd):
    subprocess.run(args, cwd=cwd, check=True)


def unpack(work, name):
    filename, digest = ARCHIVES[name]
    archive = work / filename
    if not archive.is_file() or hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
        run("curl", "-fsSL", "--retry", "2", RELEASE + filename, "-o", archive, cwd=work)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Invalid release archive: {archive}")
    directory = work / name
    directory.mkdir(exist_ok=True)
    run("tar", "-xzf", archive, "-C", directory,
        "--strip-components=1" if name == "upstream" else "--strip-components=0", cwd=work)
    return directory


def enable_c5(source, fw):
    components = fw / "components"
    for name in ("pocket_runtime", "pocket_guest_quickjs"):
        target = components / name
        shutil.copytree(source / "platforms/esp-idf" / name, target, dirs_exist_ok=True,
                        ignore=shutil.ignore_patterns("idf_component.yml"))
        cmake = target / "CMakeLists.txt"
        cmake.write_text(cmake.read_text().replace("esp32c3 esp32c6", "esp32c3 esp32c6 esp32c5"))
    runtime = components / "pocket_runtime"
    shutil.copytree(source / "contracts/generated", runtime / "include", dirs_exist_ok=True)
    # C5 and C6 use the same RV32IMAC ABI in the generic software renderer.
    native = runtime / "native_archive.cmake"
    native.write_text(native.read_text().replace('STREQUAL "esp32c6"', 'MATCHES "^esp32c[56]$"'))
    guest = components / "pocket_guest_quickjs"
    for src, dst in (("src", "generated"), ("include", "include")):
        shutil.copytree(source / "engine/guest-quickjs" / src, guest / dst, dirs_exist_ok=True)
    (guest / "idf_component.yml").write_text('dependencies:\n  espressif/quickjs-ng: "0.14.0"\n')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--work", type=Path)
    parser.add_argument("--font", type=Path, required=True)
    parser.add_argument("--bun", type=Path, default=shutil.which("bun"))
    parser.add_argument("--bench", action="store_true")
    args = parser.parse_args()
    if not args.bun or not args.bun.is_file() or not args.font.is_file():
        parser.error("Provide a Bun executable and a CJK font")
    work = (args.work or Path(tempfile.mkdtemp(prefix="pocketjs-c5-"))).resolve()
    if " " in str(work):
        parser.error("Choose a space-free build directory")
    work.mkdir(parents=True, exist_ok=True)
    print("Build directory:", work, flush=True)
    bun = args.bun.resolve()
    (work / "bin").mkdir(exist_ok=True)
    if not (work / "bin/bun").exists():
        (work / "bin/bun").symlink_to(bun)
    os.environ["PATH"] = str(work / "bin") + os.pathsep + os.environ["PATH"]
    for key, folder in (("BUN_INSTALL_CACHE_DIR", "bun-cache"), ("BUN_INSTALL", "bun-home"),
                        ("XDG_CACHE_HOME", "cache"), ("IDF_COMPONENT_CACHE_PATH", "idf-cache")):
        os.environ[key] = str(work / folder)
    (work / "cache/pocket-nexus/transforms").mkdir(parents=True, exist_ok=True)
    unpack(work, "runtime")
    source = unpack(work, "upstream")
    run(bun, "install", "--frozen-lockfile", "--ignore-scripts", cwd=source)
    fw = work / "fw"
    enable_c5(source, fw)
    for name in ("CMakeLists.txt", "sdkconfig.defaults", "partitions.csv"):
        shutil.copy2(ROOT / name, fw / name)
    shutil.copytree(ROOT / "main", fw / "main", dirs_exist_ok=True)
    board = fw / "main/board"
    board.mkdir(exist_ok=True)
    for name in ("display.c", "display.h", "battery.c", "battery.h", "frame.h"):
        shutil.copy2(ROOT.parent / "main" / name, board / name)
    app = source / "apps/xiao-c5"
    shutil.copytree(ROOT / "app", app, dirs_exist_ok=True)
    shutil.copy2(args.font, app / "cjk.otf")
    run("node", ROOT / "assets.cjs", app, fw / "main/menu_assets.h", cwd=ROOT)
    shutil.copy2(ROOT / "controls.test.ts", app)
    run(bun, "controls.test.ts", cwd=app)
    config = app / "pocket.host.config.ts"
    run(bun, "tools/pocket.ts", "host", "export", "--config", config, "--out", fw / "profile", cwd=source)
    run(bun, "tools/pocket.ts", "compile", "--config", config, "--output", fw / "ui.pkb", cwd=source)
    run("idf.py", "-D", f"SDKCONFIG={fw / 'sdkconfig.menu'}",
        "-D", "POCKET_BENCH=" + ("ON" if args.bench else "OFF"), "build", cwd=fw)


if __name__ == "__main__":
    main()
