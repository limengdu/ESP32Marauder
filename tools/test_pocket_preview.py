import json
import re
import unittest
from html.parser import HTMLParser
from pathlib import Path

if __package__:
    from .build_pocket_preview import build
else:
    from build_pocket_preview import build


class PageAssets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.external = []
        self.ids = []

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if name in ("src", "href"):
                self.external.append(value)
            elif name == "id":
                self.ids.append(value)


class PocketPreviewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.console = Path(__file__).resolve().parents[1] / "xiao-console"
        cls.preview = (cls.console / "pocket" / "index.html").read_text(encoding="utf-8")

    def test_packaged_page_is_current(self):
        self.assertEqual(self.preview, build())

    def test_standalone_resources(self):
        page = PageAssets()
        page.feed(self.preview)
        self.assertFalse(page.external)
        self.assertEqual(len(page.ids), len(set(page.ids)))
        self.assertIn("connect-src 'none'", self.preview)
        self.assertNotRegex(self.preview, r"navigator\.(serial|bluetooth|geolocation|usb)\b|\bfetch\(")

    def test_catalog_and_translations(self):
        source = (self.console / "functions.js").read_text(encoding="utf-8")
        expected = re.findall(r"\{ id: '(\w+)', command:", source)
        groups = json.loads(re.search(r"const groups = (.*);", self.preview)[1])
        messages = json.loads(re.search(r"const labels = (.*);", self.preview)[1])
        self.assertEqual([key for group in groups.values() for key in group], expected)
        for i, locale in enumerate(("en", "zh-CN")):
            original = json.loads((self.console / (locale + ".json")).read_text(encoding="utf-8"))
            for key in expected:
                self.assertEqual(messages[key][i], original[key])


if __name__ == "__main__":
    unittest.main()
