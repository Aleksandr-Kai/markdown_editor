import os
import tempfile
import unittest
from pathlib import Path

from common import (Document, Preferences, Recent, classify_link, relative_src,
                    theme_variants)


class DocumentTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)

    def test_keeps_bom_crlf_and_mode(self):
        path = self.dir / "a.md"
        path.write_bytes(b"\xef\xbb\xbf# A\r\n\r\ntext\r\n")
        path.chmod(0o640)
        doc, text = Document.open(path)
        self.assertEqual(text, "# A\n\ntext\n")
        doc.save(text)
        self.assertEqual(path.read_bytes(), b"\xef\xbb\xbf# A\r\n\r\ntext\r\n")
        if os.name != "nt":  # в Windows прав Unix нет
            self.assertEqual(path.stat().st_mode & 0o777, 0o640)
        self.assertEqual(os.listdir(self.dir), ["a.md"])

    def test_symlink_stays_a_link(self):
        (self.dir / "real.md").write_text("old")
        (self.dir / "link.md").symlink_to("real.md")
        doc, _ = Document.open(self.dir / "link.md")
        doc.save("new")
        self.assertTrue((self.dir / "link.md").is_symlink())
        self.assertEqual((self.dir / "real.md").read_text(), "new")

    def test_new_file_and_external_change(self):
        doc, text = Document.open(self.dir / "new.md")
        self.assertEqual(text, "")
        doc.save("x")
        self.assertFalse(doc.changed_on_disk())
        os.utime(doc.path, ns=(1, 1))
        self.assertTrue(doc.changed_on_disk())

    def test_image_paths_are_relative(self):
        doc = "/d/notes/a.md"
        for image, src in (("/d/notes/p.png", "p.png"),
                           ("/d/notes/img/my cat.png", "img/my cat.png"),
                           ("/d/pics/p.png", "../pics/p.png"),
                           ("/d/notes/50%.png", "50%25.png"),
                           ("/d/notes/a:b.png", "./a:b.png")):
            self.assertEqual(relative_src(image, doc), src)

    def test_recent_files(self):
        recent = Recent(self.dir / "conf" / "recent.json")
        files = [self.dir / f"{i}.md" for i in range(Recent.LIMIT + 2)]
        for path in files:
            path.write_text("x")
            recent.add(path)
        recent.add(files[5])
        recent.add(self.dir / "missing.md")
        self.assertEqual(recent.paths()[:2], [str(files[5]), str(files[-1])])
        self.assertEqual(len(recent.paths()), Recent.LIMIT)
        files[5].unlink()
        self.assertNotIn(str(files[5]), recent.paths())
        recent.store.write_text("{broken")
        self.assertEqual(recent.paths(), [])

    def test_theme(self):
        prefs = Preferences(self.dir / "p.json")
        self.assertIsNone(prefs.theme)
        prefs.theme = "dark"
        self.assertEqual(Preferences(self.dir / "p.json").theme, "dark")
        self.assertEqual(theme_variants("Mint-Y-Dark-Grey", False), ["Mint-Y-Grey"])
        self.assertEqual(theme_variants("Mint-Y-Grey", True)[0], "Mint-Y-Dark-Grey")
        self.assertEqual(theme_variants("Yaru-dark", True), ["Yaru-dark"])

    def test_links(self):
        self.assertEqual(classify_link("https://a.b")[0], "web")
        self.assertEqual(classify_link("b%20c.md", "/d/a.md"), ("file", str(Path("/d/b c.md"))))
        for bad in ("javascript:alert(1)", "run.sh", "file:///bin/sh",
                    "x.desktop", "//host/a.md", "#part"):
            self.assertIsNone(classify_link(bad, "/d/a.md"), bad)


class PreferencesKeepTest(unittest.TestCase):
    def test_settings_do_not_erase_each_other(self):
        with tempfile.TemporaryDirectory() as folder:
            preferences = Preferences(Path(folder) / "p.json")
            self.assertFalse(preferences.resize_columns)
            preferences.resize_columns = True
            preferences.theme = "dark"
            self.assertTrue(preferences.resize_columns)
            self.assertEqual(preferences.theme, "dark")


if __name__ == "__main__":
    unittest.main()
