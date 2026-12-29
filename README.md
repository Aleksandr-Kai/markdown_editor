# Markdown Editor

**English** | [Русский](README.ru.md)

A markdown editor where text looks formatted as you write: the service characters are
hidden, and headings, tables, lists and images appear as in the finished document. Your
files stay plain `.md`.

![The README open in the editor: highlighter and a comment in the margin](docs/screenshot-en.png)

The main version is for Linux (GTK 4, Wayland and X11). There is also a pywebview shell for
Windows and macOS, which has not been tested on those systems yet.


## Features

**Editing**

- Headings, bold, italic, strikethrough, code, links, quotes, code blocks.
- Syntax highlighting in code blocks that name their language.
- GitHub alerts (`> [!NOTE]` and four more): coloured blocks, plain quotes in the file.
- Bulleted and numbered lists, task lists with checkboxes.
- You can type markup by hand: `# `, `- `, `1. `, `> `, `**text**` turn into formatting
  as you type.
- Unchanged paragraphs are saved as they were written. CRLF, BOM and front matter stay.

**Tables**

- The table menu inserts tables, adds and removes rows and columns, sets alignment.
- Columns do not jump while you type.
- Resizing columns with the mouse can be turned on in the settings. Markdown has no column
  widths, so they are kept in the notes file and the `.md` is not changed.

**Images**

- Pick a file in a dialog; the path is written relative to the document.
- Paste from the clipboard (`Ctrl+V`): the file is saved to `images/` next to the document.
- Replace an image with one button in its corner; drag it to move it.
- If an image lies above the document folder, the editor offers to copy it to `images/`.
- An HTML `<img>` tag gets an icon: thumbnail on hover, viewer on click.

**Formulas**

- Inline `$…$` and display `$$…$$` in LaTeX notation, rendered with KaTeX.
- Click a formula to edit its source; `Enter` (`Ctrl+Enter` in a block) closes, `Esc` reverts.
- Typing `$x^2$` turns into a formula at once. Prices such as "$5 and $10" stay text.
- This is a markdown extension: GitHub, Obsidian and Pandoc understand it, some tools do not.

**Diagrams**

- The diagram button inserts a block with a sample.
- A `mermaid` code block is shown as a diagram; click it to edit the code.
- The document is not changed. GitHub renders such blocks too, some tools show the code.

**Search and navigation**

- Find and replace (`Ctrl+F`, `Ctrl+H`) in the document and in the source.
- Outline (`Ctrl+Shift+O`); `Ctrl+click` on a `#heading` link jumps to the section.
- Wiki links and `H~2~O` get no special rendering, but are kept
  intact.

**Export and printing**

- Export to a single HTML file (images, formulas and diagrams inside) and to PDF, print
  (`Ctrl+P`).
- The output uses light colours; comments are left out, highlighting stays. Raw HTML from the
  document appears as text, as in the editor.
- On Windows and macOS, save PDF from the print dialog.

**Highlighter and comments**

- Highlight fragments in four colours.
- Comments in the margin, like in Word.
- The `.md` is not changed: everything is stored in `name.md.notes.json` next to it.
  Without that file the document opens as ordinary markdown.

**Source**

- A switch in the status bar: document, both side by side, source.
- The interface is in English and Russian, following the system language by default.
- The last file can be reopened at startup.
- A “standard markdown only” mode shows extensions as text and turns the marker and comments off.
- Side by side, the cursor position is highlighted in the other half: the word, or the whole line when
  the cursor is at its end, and that half scrolls to the same height.
- The source is editable, and what you type is saved without reformatting.

**Files**

- Recently opened files.
- The `.mdz` format: document and images in a single file.
- Pack: the document, linked local files and notes in a zip to send to someone.
- When a document gets linked files (images or notes), the editor says so on saving and
  offers `.mdz` or a separate folder.

The settings change the font size and turn on line numbers in the source view.

Light and dark themes: follows the system at first, can be switched in the settings.

## Installing on Linux

### deb package (Ubuntu 24.04, Mint 22, Debian 13 and newer)

Download `markdown-editor_0.2.0_all.deb` from the [release page](https://github.com/Aleksandr-Kai/markdown_editor/releases/latest):

```bash
sudo apt install ./markdown-editor_0.2.0_all.deb
```

This adds a menu entry and the `mdedit` command. `apt` installs GTK and Python as needed.

### Single pyz file

`MarkdownEditor.pyz` runs without installing, but GTK and WebKitGTK must be present
(see "From source"):

```bash
python3 MarkdownEditor.pyz file.md
```

On first run it unpacks itself into `~/.cache/markdown-editor`. On Windows and macOS it needs
`pip install pywebview`; it has not been tested there.

### Flatpak package

Download `MarkdownEditor.flatpak` from the [release page](https://github.com/Aleksandr-Kai/markdown_editor/releases/latest) and install it:

```bash
flatpak install MarkdownEditor.flatpak
```

Flatpak fetches the GNOME runtime from Flathub if you do not have it yet (hundreds of
megabytes). No builder or SDK is needed. The app has access to all your files: images and
the notes file live next to the document.

### From source

You need Python 3, GTK 4.14 or newer and WebKitGTK 6.0. On Ubuntu, Mint and Debian:

```bash
sudo apt install python3-gi gir1.2-gtk-4.0 gir1.2-webkit-6.0
```

Run without installing:

```bash
./run.sh file.md
```

Add a menu entry (under Office) and open `.md` and `.mdz` files with a double click:

```bash
./install.sh
```

This also adds the `mdedit file.md` command, usable from any folder.

The menu entry and the command point to the project folder, so do not move it afterwards.

## Windows and macOS

On Windows, download `MarkdownEditor.exe` from the [release page](https://github.com/Aleksandr-Kai/markdown_editor/releases/latest). It needs WebView2,
usually present on Windows 10 and 11. The file is not signed, so Windows may warn about an
unknown publisher. The interface has not been checked on a real Windows machine yet.

Running from source (Windows and macOS, Python 3.10 or newer):

```bash
pip install -r desktop/requirements.txt
```

```bash
python desktop/markdown_editor_desktop.py
```

## The .mdz format

An ordinary zip with the `.mdz` extension, containing `index.md`, the images and, if any,
the notes file `index.md.notes.json`. Rename it to `.zip` to open it without the editor.

- While there are no linked files, the document is saved as plain `.md`. When a new image
  appears or there are notes, the editor offers `.mdz`.
- Images picked in an open `.mdz` are copied into it.
- "Save as" with the `.md` extension writes the archive contents out into a folder.

## Keys

| Keys | Action |
|---|---|
| Ctrl+N, Ctrl+O | new file, open |
| Ctrl+S, Ctrl+Shift+S | save, save as |
| Ctrl+Z, Ctrl+Shift+Z | undo, redo |
| Ctrl+1…6, Ctrl+0 | heading, normal text |
| Ctrl+B, Ctrl+I, Ctrl+E | bold, italic, code |
| Ctrl+K | link |
| Ctrl+Shift+M, Ctrl+Alt+M | highlighter, comment |
| Ctrl+Alt+F | formula |
| Ctrl+F, Ctrl+H | find, replace |
| Ctrl+Shift+O | outline |
| Ctrl+P | print |
| Ctrl+/, Ctrl+\ | source instead of the document, source side by side |
| Ctrl+click | open a link |
| F1 | help with all shortcuts |

## Development

The editor core is in `web/` and is built on [Milkdown](https://milkdown.dev). The shells
are in `linux/` and `desktop/`, file handling is in `common.py` and `pack.py`.

The build is committed in `dist/`; rebuild it after changing `web/`:

```bash
npm install && npm run build
```

```bash
python3 -m unittest
```

### Building packages

Only needed if you build the packages yourself. For Flatpak, the builder and the SDK are
downloaded once, several gigabytes:

```bash
flatpak remote-add --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
```

```bash
flatpak install --system flathub org.flatpak.Builder org.gnome.Platform//50 org.gnome.Sdk//50
```

```bash
./flatpak/build.sh
```

The script installs the app and puts `MarkdownEditor.flatpak` into `release`.

`.deb` and `.pyz` are built into `release` without any downloads:

```bash
./packaging/build.py
```

`desktop\build.bat` builds a single exe into `release` on Windows. GitHub Actions
(`Windows exe`) builds the same exe, started by hand or by a `v*` tag.

## License

[MIT](LICENSE)
