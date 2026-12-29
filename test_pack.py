import tempfile
import unittest
import zipfile
from pathlib import Path

from pack import Pack


class PackTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name) / "base"
        self.put("doc/img/a.png", "A")
        self.put("shared/my pic.png", "B")
        self.put("other/my pic.png", "C")
        self.put("doc/sub/page.md", "back ![x](../img/a.png) [up](../main.md)\n")
        self.put("shared/.ssh/id", "KEY")

    def put(self, name, text):
        path = self.dir / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode())
        return path

    def pack(self, text):
        archive = self.dir / "out.zip"
        pack = Pack(self.put("doc/main.md", text))
        pack.write(archive)
        with zipfile.ZipFile(archive) as z:
            return pack, {n: z.read(n).decode() for n in z.namelist()}

    def test_collects_and_rewrites(self):
        text = ("![a](img/a.png) ![b](<../shared/my pic.png>)\r\n"
                '<img src="../other/my pic.png" width="5">\r\n'
                "[page](sub/page.md#part) [web](https://a.b/x.png) [top](#top)\r\n"
                "`![no](../nothing.png)`\r\n\r\n```\r\n![no](../nothing.png)\r\n```\r\n"
                "[ref]: ../shared/my%20pic.png\r\n")
        pack, files = self.pack(text)
        self.assertEqual(sorted(files), ["files/my pic-2.png", "files/my pic.png",
                                         "img/a.png", "main.md", "sub/page.md"])
        self.assertEqual(files["main.md"], text
                         .replace("<../shared/my pic.png>", "<files/my pic.png>")
                         .replace('"../other/my pic.png"', '"files/my pic-2.png"')
                         .replace("../shared/my%20pic.png", "<files/my pic.png>"))
        self.assertEqual(files["sub/page.md"], "back ![x](../img/a.png) [up](../main.md)\n")
        self.assertEqual(pack.missing, [])
        self.assertEqual((self.dir / "doc/main.md").read_bytes().decode(), text)

    def test_missing_and_hidden_files_are_reported_not_packed(self):
        pack, files = self.pack("![a](nope.png) [k](../shared/.ssh/id)")
        self.assertEqual(list(files), ["main.md"])
        self.assertEqual(len(pack.missing), 1)
        self.assertEqual(len(pack.skipped), 1)
        self.assertIn("Пропущены", pack.summary())

    def test_symlink_to_hidden_file_is_skipped(self):
        (self.dir / "doc/link.png").symlink_to(self.dir / "shared/.ssh/id")
        pack, files = self.pack("![a](link.png)")
        self.assertEqual(list(files), ["main.md"])

    def test_archive_cannot_overwrite_a_source(self):
        pack = Pack(self.put("doc/main.md", "![a](img/a.png)"))
        with self.assertRaises(OSError):
            pack.write(self.dir / "doc/img/a.png")


if __name__ == "__main__":
    unittest.main()
