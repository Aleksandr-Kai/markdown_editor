#!/usr/bin/env bash
# Запускает Markdown Editor в Linux, предварительно проверив зависимости.
set -euo pipefail
dir="$(dirname "$(readlink -f "$0")")"

if ! python3 - 2>/dev/null <<'PY'
import gi
gi.require_version("Gtk", "4.0")
gi.require_version("WebKit", "6.0")
from gi.repository import Gtk, WebKit
raise SystemExit(Gtk.check_version(4, 12, 0) is not None)
PY
then
    echo "Нужны Python 3, GTK 4.12 или новее и WebKitGTK 6.0." >&2
    echo "Установите: sudo apt install python3-gi gir1.2-gtk-4.0 gir1.2-webkit-6.0" >&2
    exit 1
fi

exec python3 "$dir/linux/markdown_editor.py" "$@"
