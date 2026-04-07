# MediaPlus for DokuWiki

A ranger-style, keyboard-driven media manager that replaces DokuWiki's default media popup with a fast, feature-rich 3-pane file browser.

![License](https://img.shields.io/badge/license-GPL%202-blue)
![DokuWiki](https://img.shields.io/badge/DokuWiki-2024+-green)
![PHP](https://img.shields.io/badge/PHP-7.4+-purple)

## Features

### Core

- **3-pane layout** — parent directories, current directory, and file preview
- **Vim-style keyboard navigation** — `j`/`k` to move, `h`/`l` to navigate directories, `/` to filter, `:` for commands
- **Clickable command bar** — every keyboard shortcut is also a tappable button for mobile/tablet use
- **4 dark themes** — Tokyo Night, Matrix, Purple, atari911.net (cycle with `T`)
- **Fuzzy search** — `/` to filter files in the current directory, `n`/`N` for next/prev match
- **Global search** — `:search query` to find files across all namespaces

### File Operations

- **Upload** (`u`) — drag & drop or file picker, with chunked upload system (2 MB chunks)
- **Rename** (`r`) — files and folders, with automatic wiki reference relinking
- **Delete** (`dd`) — files and empty directories
- **Cut/Paste** (`yy`/`pp`) — move files between namespaces with relink prompt
- **Batch select** (`Space`) — select multiple files, `Ctrl+A` to select all
- **Visual mode** (`v`) — range selection like Vim

### Upload System

- **Chunked uploads** — files upload in 2 MB chunks, surviving PHP timeout limits
- **Pause/Resume** — pause individual files or the entire batch; resume continues from the exact byte offset (persisted in IndexedDB)
- **Per-file controls** — each file in the queue has ⏸ pause, × cancel, ▲▼ reorder buttons
- **Persistent queue** — uploads survive page navigation; reopen the manager and they resume automatically
- **Stacking** — start a new upload while one is running; files append to the same panel
- **Progress** — per-file and overall progress bars with speed and ETA

### File Viewer

- **Images** — full zoom/pan viewer with mouse wheel zoom, click+drag pan, keyboard shortcuts (`+`/`-`/`0`)
- **Video** — native HTML5 player with controls, autoplay, seeking
- **Audio** — native player with controls
- **PDF** — embedded iframe viewer
- **Text files** — monospace source viewer (txt, md, json, csv, yaml, css, js, php, py, etc.)
- **Navigation** — `h`/`l` to cycle through files, `f` for fullscreen, `D` to download

### Zip Browsing

- **Native traversal** — press `l`/`Enter` on a `.zip` file to browse its contents like a directory
- **Full preview** — images, videos, PDFs, and text files render directly from inside the zip
- **Download** — `D` to download individual files from within the zip
- **Extract** — `x` to extract selected files to the current namespace
- **Navigation** — `h` to go up, `q`/`Escape` to exit zip mode

### Image Scraping

- **Web scraper** (`S` or `:scrape url`) — fetch images from any web page
- **Reddit galleries** — client-side fetch bypasses 403 blocks
- **Imgur albums** — API-based extraction
- **Wikipedia/Wikimedia** — deduplicates resolution variants, fetches full-res from Commons API

### Wiki Integration

- **Insert syntax** (`i`) — configurable wiki syntax insertion with alignment, size, linking, caption options
- **Batch insert** (`I`) — apply same options to all selected files
- **Usage search** — find which wiki pages reference a file
- **Revision history** — browse, preview, restore, and delete old revisions
- **Reference relinking** — after rename/move, automatically updates `{{ }}` embeds, data plugin entries, and table references across all wiki pages
- **Keep-open mode** (`K`) — manager stays open after inserting files

### Settings & Info

- `:settings` — view server info, upload limits, PHP config, disk usage, plugin settings
- Admin config link for DokuWiki administrators
- Upload tips with PHP/nginx configuration guidance

### External Editor

- `E` key opens files in an external application via a custom URI protocol
- Includes PowerShell handler and Windows registry files for setup
- Configurable per-extension overrides

## Installation

### Manual

1. Download the latest release zip
2. Extract to `lib/plugins/mediaplus/`
3. Clear DokuWiki's cache: **Admin → Manage Plugins** or delete `data/cache/`

### DokuWiki Extension Manager

Search for "MediaPlus" in **Admin → Extension Manager**.

## Configuration

**Admin → Configuration Settings → MediaPlus**

| Setting | Default | Description |
|---------|---------|-------------|
| `default_view` | `grid` | Default view mode (`grid` or `list`) |
| `grid_columns` | `4` | Number of columns in grid view |
| `thumb_size` | `120` | Thumbnail size in pixels |
| `upload_maxsize` | `0` | Max upload size in bytes (0 = PHP default) |
| `enable_editor` | `on` | Enable built-in image editor |
| `enable_usage` | `on` | Enable file usage tracking |
| `enable_batch` | `on` | Enable batch operations |
| `default_theme` | `tokyo` | Default theme for new users |
| `external_editor` | *(empty)* | URI template for external editor (e.g. `openwith:{url}`) |

## Keyboard Reference

### Navigation

| Key | Action |
|-----|--------|
| `j` / `↓` | Move cursor down |
| `k` / `↑` | Move cursor up |
| `h` / `←` | Go to parent directory |
| `l` / `→` / `Enter` | Enter directory / open file / browse zip |
| `gg` | Jump to first item |
| `G` | Jump to last item |
| `PageDown` / `PageUp` | Page navigation |
| `/` | Filter files (fuzzy search) |
| `n` / `N` | Next/previous search match |

### File Operations

| Key | Action |
|-----|--------|
| `i` | Insert file into wiki page |
| `I` | Batch insert all selected files |
| `u` | Upload files |
| `r` | Rename file or folder |
| `dd` | Delete file or empty directory |
| `yy` | Cut file(s) for moving |
| `pp` | Paste (move) cut files to current directory |
| `D` | Download file(s) |
| `Space` | Toggle selection |
| `v` | Visual selection mode |
| `Ctrl+A` | Select all |

### Views & Modes

| Key | Action |
|-----|--------|
| `l` (on .zip) | Browse zip contents |
| `x` (in zip) | Extract selected to current namespace |
| `S` | Scrape images from URL |
| `E` | Open in external editor |
| `K` | Toggle keep-open mode |
| `T` | Cycle theme |
| `L` | Message log |
| `?` | Help screen |
| `q` / `Escape` | Close / exit mode |

### Commands (`:` prompt)

| Command | Action |
|---------|--------|
| `:cd namespace` | Navigate to namespace |
| `:search query` | Global file search |
| `:scrape url` | Scrape images from URL |
| `:theme [name]` | Set or cycle theme |
| `:settings` | Server info panel |
| `:zip` | Browse zip at cursor |
| `:sort name\|size\|date` | Sort file list |
| `:filter image\|video\|all` | Filter by type |

## External Editor Setup

### Windows (Generic — opens with default app)

1. Copy `extras/open-with-default.ps1` and `extras/openwith-protocol.reg` to a permanent location
2. Edit the `.reg` file to set the path to the PowerShell script
3. Double-click the `.reg` file to register the `openwith:` protocol
4. Set `external_editor` to `openwith:{url}` in plugin config

The PowerShell script downloads the file to a temp directory and opens it with the Windows default application. You can add per-extension overrides in the `$overrides` hashtable.

## Themes

| Theme | Description |
|-------|-------------|
| **Tokyo Night** | Cool blue-purple palette (default) |
| **Matrix** | Green-on-black terminal aesthetic |
| **Purple** | Deep purple with pink accents |
| **atari911.net** | Green accent on dark grey, amber highlights |

Users can cycle themes with `T` or set one with `:theme matrix`. The choice persists in localStorage. Users who haven't explicitly chosen a theme see the admin-configured default.

## Browser Support

- Chrome / Brave / Edge 80+
- Firefox 78+
- Safari 14+
- Mobile Safari / Chrome (touch-friendly command bar)

## Requirements

- DokuWiki 2024+
- PHP 7.4+ with `ZipArchive` extension (for zip browsing)
- cURL recommended (for image scraping)

## License

GPL 2 — see [LICENSE](LICENSE) for details.

## Credits

Developed as a DokuWiki plugin. Uses no external JavaScript frameworks — pure vanilla JS with DokuWiki's built-in jQuery available but unused.
