"""Build the self-contained 240 by 296 display simulator."""

import json
import re
from pathlib import Path

CONSOLE = Path(__file__).resolve().parents[1] / "xiao-console"
POCKET = CONSOLE / "pocket"


def read(path):
    return path.read_text(encoding="utf-8")


def data(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")


def build():
    source = read(CONSOLE / "functions.js")
    groups = {}
    for name, body in re.findall(r"^  (\w+): \[\n(.*?)^  \],", source, re.M | re.S):
        groups[name] = re.findall(r"{ id: '(\w+)'", body)
    aliases = {}
    for line in source.splitlines():
        match = re.search(r"{ id: '(\w+)', command: '([^']+)'", line)
        if match and not any(flag in line for flag in ("confirm:", "action:", "password:")):
            aliases[match[1]] = match[2]
    ids = [key for group in groups.values() for key in group]
    if len(set(ids)) != 43:
        raise ValueError("Review the pocket routes against the console operation catalog")
    labels = json.loads(read(POCKET / "labels.json"))
    for index, locale in enumerate(("en", "zh-CN")):
        original = json.loads(read(CONSOLE / (locale + ".json")))
        for key in ids:
            labels.setdefault(key, [None, None])
            labels[key][index] = original[key]
    if any(len(pair) != 2 or not all(pair) for pair in labels.values()):
        raise ValueError("Each pocket label needs two translations")
    example = re.search(r"const EXAMPLE = (\[.*?\])\.map", read(CONSOLE / "signal-map.js"), re.S)[1]
    channels = re.search(r"const channelChoices = (\[.*?\])\.map", source)[1]
    modules = ("icons", "model", "maps", "views", "app")
    script = "\n".join(read(POCKET / (name + ".js")) for name in modules)
    missing = set(re.findall(r"\bt\('([\w-]+)'", script)) - labels.keys()
    if missing:
        raise ValueError(sorted(missing))
    field = read(CONSOLE / "signal-field.js").replace("export function", "function")
    bundle = f"""const groups = {data(groups)};
const labels = {data(labels)};
const aliases = {data(aliases)};
const sample = {example};
const channels = {channels};
const paintField = (() => {{
{field}
return drawSignalField;
}})();
{script}"""
    html = read(POCKET / "shell.html").replace("/* styles */", read(POCKET / "pocket.css"))
    return html.replace("/* modules */", bundle)


if __name__ == "__main__":
    (POCKET / "index.html").write_text(build(), encoding="utf-8")
