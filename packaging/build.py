#!/usr/bin/env python3
"""Собирает release/MarkdownEditor.pyz и, если есть dpkg-deb, пакет .deb."""
import shutil
import subprocess
import sys
import tempfile
import zipapp
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RELEASE = ROOT / "release"
sys.path.insert(0, str(ROOT))
import common  # noqa: E402

PACKAGE = "markdown-editor"
APP_ID = "local.MarkdownEditor"
MAINTAINER = "Aleksandr-Kai <65232655+Aleksandr-Kai@users.noreply.github.com>"
DEPENDS = ("python3 (>= 3.10), python3-gi, gir1.2-gtk-4.0 (>= 4.14), "
           "gir1.2-webkit-6.0")


def copy_app(target, *shells):
    target.mkdir(parents=True, exist_ok=True)
    for name in ("common.py", "i18n.py", "pack.py"):
        shutil.copyfile(ROOT / name, target / name)
    for name in ("dist", *shells):
        shutil.copytree(ROOT / name, target / name,
                        ignore=shutil.ignore_patterns("__pycache__", "*.bat", "*.ico"))


def build_pyz():
    target = RELEASE / "MarkdownEditor.pyz"
    with tempfile.TemporaryDirectory() as temp:
        copy_app(Path(temp), "linux", "desktop")
        shutil.copyfile(ROOT / "packaging" / "pyz_main.py", Path(temp) / "__main__.py")
        zipapp.create_archive(temp, target, interpreter="/usr/bin/env python3",
                              compressed=True)
    return target


def build_deb():
    target = RELEASE / f"{PACKAGE}_{common.VERSION}_all.deb"
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        share = root / "usr" / "share"
        copy_app(share / PACKAGE, "linux")

        def write(path, text):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")

        write(root / "usr" / "bin" / "mdedit",
              f'#!/bin/sh\nexec python3 /usr/share/{PACKAGE}/linux/markdown_editor.py "$@"\n')
        write(share / "applications" / f"{APP_ID}.desktop", f"""[Desktop Entry]
Type=Application
Name=Markdown Editor
Comment=Markdown editor with live formatting
Comment[ru]=Редактор markdown с форматированием на лету
Exec=mdedit %F
Icon={APP_ID}
Terminal=false
Categories=Office;WordProcessor;
MimeType=text/markdown;text/x-markdown;application/x-mdz;
StartupWMClass={APP_ID}
""")
        # Описание типа .mdz то же, что у Flatpak.
        mime = share / "mime" / "packages" / f"{PACKAGE}.xml"
        mime.parent.mkdir(parents=True)
        shutil.copyfile(next((ROOT / "flatpak").glob("*.mime.xml")), mime)
        icon = share / "icons" / "hicolor" / "scalable" / "apps" / f"{APP_ID}.svg"
        icon.parent.mkdir(parents=True)
        shutil.copyfile(ROOT / "linux/icons/hicolor/scalable/apps" / f"{APP_ID}.svg", icon)
        doc = share / "doc" / PACKAGE / "copyright"
        doc.parent.mkdir(parents=True)
        shutil.copyfile(ROOT / "LICENSE", doc)
        write(root / "DEBIAN" / "control", f"""Package: {PACKAGE}
Version: {common.VERSION}
Architecture: all
Maintainer: {MAINTAINER}
Depends: {DEPENDS}
Section: editors
Priority: optional
Homepage: {common.REPOSITORY}
Description: WYSIWYG markdown editor
 Markdown is edited as formatted text, the markup stays hidden.
 The interface is in English and Russian.
""")
        # Права не должны зависеть от umask того, кто собирает.
        for path in [root, *root.rglob("*")]:
            path.chmod(0o755 if path.is_dir() or path.name == "mdedit" else 0o644)
        subprocess.run(["dpkg-deb", "--root-owner-group", "--build", temp, str(target)],
                       check=True, stdout=subprocess.DEVNULL)
    return target


if __name__ == "__main__":
    if not common.INDEX.exists():
        sys.exit("Не собрано веб-ядро: выполните npm install && npm run build")
    RELEASE.mkdir(exist_ok=True)
    print("Готово:", build_pyz().relative_to(ROOT))
    if shutil.which("dpkg-deb"):
        print("Готово:", build_deb().relative_to(ROOT))
    else:
        print("dpkg-deb не найден, пакет .deb пропущен.")
