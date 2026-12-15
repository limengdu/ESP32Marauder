"""Pack the current browser console into a 480×320 standalone preview."""

import base64
import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
CONSOLE = ROOT / "xiao-console"
OUTPUT = ROOT / "c5-handheld-preview.html"


def build_preview():
    imports = {}
    for path in sorted(CONSOLE.glob("*.js")):
        source = path.read_text(encoding="utf-8")
        source = re.sub(r"from '\./([\w-]+\.js)(?:\?[^']*)?'", r"from 'xiao/\1'", source)
        encoded = base64.b64encode(source.encode()).decode("ascii")
        imports["xiao/" + path.name] = "data:text/javascript;base64," + encoded

    html = (CONSOLE / "index.html").read_text(encoding="utf-8").replace(
        '<html lang="en">', '<html lang="en" data-handheld-preview>'
    )

    def inline_style(match):
        css = (CONSOLE / match[1]).read_text(encoding="utf-8")
        # Use the stylesheet's system fonts when opening a local copy offline.
        return "<style>\n" + re.sub(r"^@import[^\n]+\n", "", css) + "\n</style>"

    html = re.sub(r'<link rel="stylesheet" href="([\w-]+\.css)(?:\?[^"]*)?">', inline_style, html)
    scripts = []
    for language in ["en", "zh-CN"]:
        dictionary = json.loads((CONSOLE / f"{language}.json").read_text(encoding="utf-8"))
        data = json.dumps(dictionary, ensure_ascii=False).replace("<", r"\u003c")
        scripts.append(f'<script type="application/json" id="locale-{language}">{data}</script>')
    scripts.append('<script type="importmap">' + json.dumps({"imports": imports}) + "</script>")
    scripts.append("<script type=\"module\">import 'xiao/app.js';</script>")
    html, count = re.subn(r'<script type="module" src="app\.js[^"]*"></script>', lambda _: "\n".join(scripts), html)
    if count != 1:
        raise ValueError("Expected one console entry point")
    OUTPUT.write_text(html, encoding="utf-8")


if __name__ == "__main__":
    build_preview()
