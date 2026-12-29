"""Точка входа MarkdownEditor.pyz.

WebKit и значки читают файлы с диска, а не из архива, поэтому при первом
запуске содержимое распаковывается в кэш пользователя.
"""
import hashlib
import os
import runpy
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path


def cache_dir():
    if sys.platform == "win32":
        root = os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local"
    elif sys.platform == "darwin":
        root = Path.home() / "Library" / "Caches"
    else:
        root = os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache"
    return Path(root) / "markdown-editor"


def unpack():
    """Папка с файлами этой сборки; у новой сборки она своя."""
    archive = Path(__file__).parent
    folder = cache_dir() / hashlib.sha256(archive.read_bytes()).hexdigest()[:16]
    if not folder.is_dir():
        folder.parent.mkdir(parents=True, exist_ok=True)
        temp = tempfile.mkdtemp(dir=folder.parent)
        with zipfile.ZipFile(archive) as z:
            z.extractall(temp)
        try:
            os.rename(temp, folder)  # целиком, чтобы не запустить полураспакованное
        except OSError:  # успел другой запуск
            shutil.rmtree(temp, ignore_errors=True)
    return folder


def main():
    if sys.platform.startswith("linux"):
        try:
            import gi
            gi.require_version("Gtk", "4.0")
            gi.require_version("WebKit", "6.0")
        except (ImportError, ValueError):
            sys.exit("Нужны GTK 4.12 или новее и WebKitGTK 6.0:\n"
                     "sudo apt install python3-gi gir1.2-gtk-4.0 gir1.2-webkit-6.0")
        script = "linux/markdown_editor.py"
    else:
        try:
            import webview  # noqa: F401
        except ImportError:
            sys.exit("Нужен pywebview: pip install pywebview")
        script = "desktop/markdown_editor_desktop.py"
    runpy.run_path(str(unpack() / script), run_name="__main__")


main()
