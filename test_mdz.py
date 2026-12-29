import tempfile
import unittest

import pack
import zipfile
from pathlib import Path

from common import Document


class MdzTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)

    def put(self, name, text):
        path = self.dir / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode())
        return path

    def names(self, path):
        with zipfile.ZipFile(path) as z:
            return sorted(z.namelist())

    def archive(self, **files):
        path = self.dir / "a.mdz"
        with zipfile.ZipFile(path, "w") as z:
            for name, text in files.items():
                z.writestr(name.replace("__", "/"), text)
        return path

    def test_offer_appears_only_for_new_images(self):
        self.put("doc/old.png", "1")
        self.put("doc/new.png", "2")
        doc, text = Document.open(self.put("doc/a.md", "![o](old.png) [l](new.png)\n"))
        self.assertFalse(doc.offers_mdz(text, doc.path))
        self.assertTrue(doc.offers_mdz(text + "![n](new.png)\n", doc.path))
        self.assertFalse(doc.offers_mdz(text + "![n](new.png)\n", self.dir / "a.mdz"))

    def test_convert_edit_and_reopen(self):
        self.put("pics/p.png", "P")
        doc, _ = Document.open(self.put("doc/a.md", "x\r\n"))
        text = doc.save("![p](../pics/p.png)\n", self.dir / "a.mdz")
        self.assertEqual(text, "![p](files/p.png)\n")
        self.assertEqual(self.names(self.dir / "a.mdz"), ["files/p.png", "index.md"])
        # картинка, выбранная в открытом .mdz, копируется внутрь
        src = doc.image_src(self.put("other/q.png", "Q"))
        self.assertEqual(src, "images/q.png")
        doc.save(f"![q]({src})\n")
        self.assertEqual(self.names(self.dir / "a.mdz"), ["images/q.png", "index.md"])
        again, text = Document.open(self.dir / "a.mdz")
        self.assertEqual(text, "![q](images/q.png)\n")
        self.assertTrue(again.crlf)

    def test_untrusted_archive_cannot_pull_files(self):
        secret = self.put("secret.txt", "S")
        path = self.archive(**{"index.md": f"[s]({secret.as_uri()})\n", "extra.txt": "E"})
        doc, text = Document.open(path)
        doc.save(text)
        self.assertEqual(self.names(path), ["extra.txt", "index.md"])

    def test_bad_archives(self):
        for bad in (self.archive(**{"index.md": "", "..__evil": "x"}),):
            with self.assertRaises(OSError):
                Document.open(bad)
        self.assertFalse((Path(tempfile.gettempdir()) / "evil").exists())
        with self.assertRaises(OSError):
            Document.open(self.put("not.mdz", "text"))

    def test_image_above_the_document(self):
        outside = self.put("pics/p p.png", "P")
        doc, _ = Document.open(self.put("doc/a.md", "x"))
        for src in ("../pics/p p.png", str(outside), outside.as_uri()):
            self.assertEqual(doc.outside_image(src), outside, src)
        for src in ("p.png", "images/../p.png", "https://a.b/p.png", ""):
            self.assertIsNone(doc.outside_image(src), src)
        self.assertEqual(doc.copy_image(outside), "images/p p.png")
        self.assertEqual(doc.copy_image(outside), "images/p p.png")
        self.put("other/p p.png", "Q")
        self.assertEqual(doc.copy_image(self.dir / "other/p p.png"), "images/p p-2.png")
        with self.assertRaises(OSError):
            doc.copy_image(self.dir / "pics/missing.png")

    def test_folder_offer_only_in_shared_folder(self):
        self.put("own/images/p.png", "P")
        self.put("own/.hidden", "")
        doc, text = Document.open(self.put("own/a.md", "![p](images/p.png)\n"))
        self.assertFalse(doc.offers_folder(text, doc.path))
        self.assertFalse(doc.offers_folder("без картинок", doc.path))
        self.put("own/images/unused.png", "U")  # внутри своей подпапки не считается
        self.put("own/other.txt", "x")
        self.assertTrue(doc.offers_folder(text, doc.path))

    def test_move_to_own_folder(self):
        self.put("shared/p.png", "P")
        self.put("pics/q.png", "Q")
        self.put("shared/LICENSE", "L")
        text = ("![p](p.png) ![q](../pics/q.png) [l](LICENSE) [me](a.md#x)\r\n")
        doc, shown = Document.open(self.put("shared/a.md", text))
        result = doc.save_to_folder(shown, doc.path)
        self.assertEqual(result, "![p](p.png) ![q](images/q.png) [l](../LICENSE) [me](a.md#x)\n")
        self.assertEqual(doc.path, self.dir / "shared/a/a.md")
        self.assertFalse((self.dir / "shared/a.md").exists())
        self.assertTrue((self.dir / "shared/p.png").exists())
        self.assertEqual((self.dir / "shared/a/images/q.png").read_text(), "Q")
        self.assertEqual(doc.path.read_bytes().count(b"\r\n"), 1)

    def test_move_does_not_overwrite(self):
        self.put("s/p.png", "P")
        self.put("s/a/a.md", "чужой")
        doc, text = Document.open(self.put("s/a.md", "![p](p.png)\n"))
        with self.assertRaises(OSError):
            doc.save_to_folder(text, doc.path)
        self.assertEqual((self.dir / "s/a/a.md").read_text(), "чужой")
        self.assertTrue(doc.path.exists())

    NOTES = '{"version": 1, "items": [{"quote": "x"}]}'

    def test_notes_live_beside_the_document(self):
        doc, text = Document.open(self.put("a.md", "x\n"))
        self.assertEqual((doc.notes, doc.notes_broken), ("", False))
        doc.notes = self.NOTES
        doc.save(text)
        sidecar = self.dir / "a.md.notes.json"
        self.assertEqual(Document.open(doc.path)[0].notes, self.NOTES)
        doc.save(text, self.dir / "b.md")
        self.assertTrue(sidecar.exists() and (self.dir / "b.md.notes.json").exists())
        doc.notes = ""
        doc.save(text)
        self.assertFalse((self.dir / "b.md.notes.json").exists())
        self.assertTrue(sidecar.exists())

    def test_foreign_notes_file_is_kept(self):
        sidecar = self.put("a.md.notes.json", "чужое")
        doc, text = Document.open(self.put("a.md", "x\n"))
        self.assertTrue(doc.notes_broken)
        doc.save(text)
        doc.notes = self.NOTES
        with self.assertRaises(OSError):
            doc.save("y\n")
        self.assertEqual((sidecar.read_text(), doc.path.read_text()), ("чужое", "x\n"))

    def test_notes_travel_with_mdz_folder_and_zip(self):
        self.put("s/p.png", "P")
        self.put("s/a.md.notes.json", self.NOTES)
        doc, text = Document.open(self.put("s/a.md", "![p](p.png) x\n"))
        pack.Pack(doc.path).write(self.dir / "out.zip")
        self.assertIn("a.md.notes.json", zipfile.ZipFile(self.dir / "out.zip").namelist())
        self.assertFalse(doc.offers_folder(text, doc.path))
        shown = doc.save(text, self.dir / "m.mdz")
        self.assertIn("index.md.notes.json", zipfile.ZipFile(self.dir / "m.mdz").namelist())
        again = Document.open(self.dir / "m.mdz")[0]
        self.assertEqual((again.notes, again.extras), (self.NOTES, []))
        (self.dir / "out").mkdir()
        again.save(shown, self.dir / "out/back.md")
        self.assertEqual((self.dir / "out/back.md.notes.json").read_text(), self.NOTES)
        other, text = Document.open(self.dir / "s/a.md")
        other.save_to_folder(text, other.path)
        self.assertTrue((self.dir / "s/a/a.md.notes.json").exists())
        self.assertFalse((self.dir / "s/a.md.notes.json").exists())

    def test_notes_are_announced_until_declined(self):
        doc, text = Document.open(self.put("s/a.md", "x\n"))
        self.put("s/other.txt", "o")
        self.assertFalse(doc.offers_mdz(text, doc.path) or doc.offers_folder(text, doc.path))
        doc.notes = self.NOTES
        self.assertTrue(doc.offers_mdz(text, doc.path) and doc.offers_folder(text, doc.path))
        self.assertIn("a.md.notes.json", doc.attached(text, doc.path))
        doc.mdz_declined = True  # «Оставить как есть»
        doc.save(text)
        self.assertFalse(doc.offers_mdz(text, doc.path))
        # при следующем открытии файл заметок уже есть, о нём напоминают снова
        self.assertTrue(Document.open(doc.path)[0].offers_mdz(text, doc.path))

    def test_back_to_md_does_not_overwrite(self):
        path = self.archive(**{"index.md": "![a](a.png)\n", "a.png": "A"})
        doc, text = Document.open(path)
        self.put("out/a.png", "other")
        with self.assertRaises(OSError):
            doc.save(text, self.dir / "out/b.md")
        (self.dir / "ok").mkdir()
        doc.save(text, self.dir / "ok/b.md")
        self.assertEqual((self.dir / "ok/a.png").read_text(), "A")


if __name__ == "__main__":
    unittest.main()
