# MediaPlus Changelog

## v2.22.1 (2026-03-09)

### Feature: Clickable command bar — full mobile support

The bottom help bar is no longer static text. Every command is now a **clickable button** that triggers its action directly:

```
[/filter] [i insert] [u upload] [a mkdir] [dd del] [r rename] [yy cut] [pp paste] [Sp sel] [T theme] [? help] [q quit]
```

**Why this matters:** On mobile devices (phones, tablets) there's no physical keyboard, so the `u` key to upload was completely inaccessible. Now you can tap "u upload" to open the file picker, tap "i insert" to insert a file, etc.

**Styling:**
- Key binding shown in accent color, bold — visually distinct from the label
- Hover highlights on desktop, active state on press
- Touch targets are intentionally compact on desktop (matching the existing bar size)
- On mobile (`@media max-width: 768px`): buttons wrap to multiple lines, font bumped to 12px, padding increased to 4px×6px for comfortable finger tapping

**Implementation:**
- Each button calls `container.focus()` after executing, so keyboard shortcuts continue working seamlessly after a click
- `stopPropagation` prevents the click from triggering drag handlers or other parent listeners
- The `j/k` and `h/l` labels remain visible as reference but don't trigger actions (navigation is done by tapping items in the file list)

## v2.22.0 (2026-03-09)

### Feature: Folder rename (r key on directories)

Pressing `r` on a directory now prompts to rename it. Since DokuWiki namespaces aren't real folders (they exist because files are inside them), renaming a folder means moving every file within it to the new path.

**How it works:**
1. Press `r` on a folder → prompt shows `rename folder: oldname`
2. Type new name → sends `rename_ns` AJAX call
3. Server recursively finds all files under the namespace
4. Moves each file from `old:ns:file` to `new:ns:file`
5. Cleans up empty directories left behind
6. Returns mappings for the relink prompt
7. If pages reference any of the moved files, asks to update references (same as single-file rename)

**Server-side `rename_ns` endpoint:**
- `_collectMediaFiles()` recursively scans the namespace directory
- Permission checks: `AUTH_DELETE` on all source files, `AUTH_UPLOAD` on destination namespace
- Handles nested sub-namespaces: `wiki:old:sub:file.jpg` → `wiki:new:sub:file.jpg`
- `_cleanEmptyDirs()` removes empty parent directories after move (bottom-up)
- Returns affected page count for the relink prompt

**After rename:** Navigates to the parent namespace with the renamed folder pre-selected.

## v2.21.2 (2026-03-09)

### Fix: NaN dates on zip entries + admin theme default not applying

**NaN-NaN-NaN NaN:NaN dates:** Zip archive entries had no `mtime` property, so `formatDate(undefined)` produced `NaN-NaN-NaN NaN:NaN`. Two fixes:
1. `formatDate()` now returns empty string for falsy or invalid timestamps
2. Zip entries inherit `mtime` from the parent zip file — so they show the zip's modification date

**Admin default theme ignored:** `applyTheme()` was writing to `localStorage` on every call — including the initial mount. So the first time the manager loaded, the admin's configured default got saved to localStorage. After that, changing the admin default had no effect because localStorage always won.

Now `applyTheme()` only sets DOM attributes — it never touches localStorage. A new `_saveTheme()` method writes to localStorage, and is only called from `cycleTheme()` (T key) and `:theme` command. This means:
- Fresh users get the admin's configured default theme
- Users who press T or use `:theme` get their preference saved and it persists
- Admin changes the default → all users who haven't explicitly chosen a theme see the new default

Also updated `applyThemeToElement()` (used for the upload panel and other detached elements) to fall back to the config default when localStorage has no value.

## v2.21.1 (2026-03-09)

### Fix: Video/audio/PDF playback from inside zip files

**The bug:** Zip file URLs used `lib/exe/ajax.php?call=plugin_mediaplus_zip_file` which goes through DokuWiki's AJAX handler. The AJAX framework starts output buffers, may send its own headers, and wraps responses — all of which corrupt binary streams. Images happened to work because browsers are tolerant of extra whitespace in image data, but `<video>` and `<audio>` elements need a clean byte stream with correct headers from the first byte.

**The fix:** Zip file serving now uses a **direct URL handler** via `ACTION_ACT_PREPROCESS`:

```
Old: lib/exe/ajax.php?call=plugin_mediaplus_zip_file&media=...&entry=...
New: doku.php?do=mediaplus_zipfile&media=...&entry=...
```

The direct handler:
1. `$event->preventDefault()` — stops DokuWiki from processing the request
2. `while (ob_get_level()) ob_end_clean()` — clears all output buffers
3. Sends raw binary with correct `Content-Type`, `Content-Length`, `Accept-Ranges`
4. Handles HTTP Range requests for video seeking (206 Partial Content)

This is the same pattern used by the existing `mediaplus_dl` and `mediaplus_batch_dl` handlers that serve file downloads reliably.

**All zip file URLs updated:** preview pane images, FileViewer URLs, and download links all use the new direct handler.

## v2.21.0 (2026-03-09)

### Feature: Open files from inside zip archives in the FileViewer

Pressing `l`/`Enter` on a file inside a zip now opens it in the full FileViewer — the same viewer used for regular media files. This means all file types that the viewer supports now work inside zips:

- **Images** — full zoom/pan viewer with mouse wheel zoom
- **Videos** — native `<video>` player with controls, autoplay, seeking
- **Audio** — native `<audio>` player
- **PDFs** — embedded `<iframe>` viewer
- **Text files** — monospace source viewer (txt, md, json, csv, yaml, etc.)
- **Other files** — file info card with download button

Navigation within the viewer works: `h`/`l` cycles through the files in the current zip directory, `D` downloads, `f` toggles fullscreen, `q` closes.

**Video seeking support:** The `zip_file` PHP endpoint now handles HTTP `Range` requests (206 Partial Content). Without this, browser video players can't seek — they only get the initial stream. Now you can click anywhere on the video timeline and it serves the correct byte range from the zip entry.

**Additional MIME types added:** mov (video/quicktime), avi, mkv, flac, aac.

**External editor hidden for zip entries:** The `E` button and hint are suppressed since zip entries don't have real DokuWiki media IDs.

**Video CSS:** Centered with black background for a proper cinema feel in the viewer.

## v2.20.2 (2026-03-09)

### Feature: Preview, download, and text view for files inside zip archives

**Image preview:** Navigating to an image inside a zip now shows it in the preview pane, rendered directly from within the zip file. Supported formats: jpg, png, gif, webp, bmp, svg.

**Text preview:** Text files (txt, md, csv, json, xml, html, css, js, php, py, sh, ini, yaml, log, etc.) load inline in a styled `<pre>` block with monospace font, capped at 10KB to keep the UI responsive. Loaded asynchronously so the metadata appears instantly.

**Download (D key):** Press `D` on any file inside a zip to download it individually, without extracting to the wiki. Creates a temporary `<a>` element with the download URL.

**Download link in preview:** Each zip file preview now includes a clickable "⬇ Download" link that opens in a new tab.

**Server-side: `zip_file` endpoint:**
- Reads a single entry from the zip via `ZipArchive::getFromName()`
- Serves raw bytes with correct `Content-Type` based on extension (40+ MIME types mapped)
- `download=1` parameter sets `Content-Disposition: attachment`
- Without `download`, sets `Content-Disposition: inline` for in-browser viewing
- Cached for 1 hour (`Cache-Control: private, max-age=3600`)
- Read-only — no sectok required

**CSS:** Added `.rng-preview-text` styling for text file previews inside zip (monospace, dark background, scrollable, max-height 300px).

## v2.20.1 (2026-03-09)

### Fix: Zip folder traversal + PageUp/PageDown page scrolling

**Zip folder traversal broken:** `enterItem()` checked `item.type === 'dir'` before `item._zipEntry`, so pressing `l` on a folder inside a zip called `this.navigate(item.id)` — treating the zip internal path as a DokuWiki namespace, which either didn't exist (showing empty) or loaded wrong content. Now `_zipEntry` is checked first: zip directories call `_zipNavigate()`, zip files just preview. Regular DokuWiki directories are only reached if the item isn't a zip entry.

**Double-back on `h`:** Because `navigate()` loaded a DokuWiki namespace while `zipMode` was still true, pressing `h` first called `_zipGoUp()` (popping from history), then the next `h` called it again (history empty → `_exitZip`). Fixed by the reordered check, and as a safety net, `navigate()` now clears all zip state (`zipMode`, `zipHistory`, etc.) when called.

**PageUp/PageDown scrolling the page:** `e.preventDefault()` alone wasn't enough in all browser contexts — the event could still propagate to the parent page. Added `e.stopPropagation()` to all navigation keys that can cause page scrolling: `j`, `k`, `ArrowDown`, `ArrowUp`, `PageDown`, `PageUp`, `Home`, `End`, `Space`.

## v2.20.0 (2026-03-09)

### Feature: Native zip file browsing

Press `l`/`Enter` on a zip file to browse its contents like a directory. Navigate folders, preview file info, select files, and extract them to the current namespace.

**How it works:**
- `l`/`Enter` on a `.zip` file → enters zip mode
- Zip contents shown as a familiar file/folder listing in pane 2
- `l`/`Enter` on a folder inside the zip → navigates deeper
- `h`/`q` → go up one level (within the zip) or exit zip mode
- `Escape` → exit zip mode entirely, back to normal browsing
- `Space` → select files inside the zip
- `x` → extract selected files (or cursor file) to the current DokuWiki namespace
- `:zip` command → enter zip mode on cursor file

**Path bar:** Shows 📦 prefix with zip path: `📦 /wiki/uploads/archive.zip/images/photos`

**Preview pane:**
- Zip directories preview their contents (like regular namespace previews)
- Zip files show path, size, and extract hint

**Extraction:**
- Selected files extracted to current namespace
- Files are cleanID-cleaned for DokuWiki compatibility
- No-overwrite: existing files get `_1`, `_2` suffixes
- Extracted files are pre-selected in the file list for immediate insert
- Media changelog entries created: "Extracted from archive.zip"

**Server-side endpoints:**
- `zip_list` — lists contents at a given path within the zip, returns dirs and files with size/extension/isImage. Skips `__MACOSX` and hidden files.
- `zip_extract` — extracts specified entries to a namespace. Uses PHP `ZipArchive`.

**Status indicators:** `[ZIP]` in status bar. Help screen updated with zip commands.

## v2.19.2 (2026-03-09)

### Fix: Cancelled uploads no longer resurrect on page refresh

**Root cause:** `cancelAll` and `_cancelFile` set `status: 'error'` via `UploadDB.update()` (async), then immediately called `clearDone()` which reads from IDB. But the status updates hadn't committed yet — so `clearDone()` still saw the records as `pending`/`paused` and didn't delete them. On next page load, `checkPendingUploads` found them and resumed.

**Fixes applied across all cleanup paths:**

1. **`cancelAll`** — now uses `UploadDB.clearAll()` which deletes everything in one transaction. No race with async status updates.

2. **`_cancelFile`** — now uses `UploadDB.remove(rec.id)` to delete the record entirely instead of setting `status: 'error'`. A cancelled file has no reason to exist in IDB.

3. **`_finish`** — uses `UploadDB.clearAll()` instead of `clearDone()`. When the batch is complete, everything should be cleaned up — done files don't need to persist.

4. **`close`** — calls `UploadDB.clearAll()` if the panel is finished (`_isFinished()` returns true). Prevents stale records from lingering after the panel is dismissed.

5. **`checkPendingUploads`** — now only resumes records that have both a `blob` AND status `pending`/`paused`. Records without blobs (corrupted/stale) are cleaned up with `clearAll()`. Error/done records are ignored entirely.

**Summary of IDB lifecycle:**
- `addFiles()` → creates records with blobs
- Each chunk → updates `chunkOffset`
- Pause → updates status to `paused` (record persists with blob + offset)
- Resume → sets status back to `pending`, continues from offset
- Cancel → **deletes record from IDB**
- Done → **deletes record from IDB**
- Finish/Close → **clears all IDB records**

## v2.19.1 (2026-03-09)

### Fix: Upload panel no longer flashes between chunks

**The flash on the file row:** Every chunk completion called `_refreshRow()` which destroyed and rebuilt the entire DOM row. For 2 MB chunks on a fast connection, this happened every fraction of a second — visible as the row flickering between "uploading" and percentage. Now chunk completions update the existing DOM elements in-place: `row._barFill.style.width`, `row._status.textContent`, `row._size.textContent`. Full `_refreshRow()` only happens on actual status changes (done/error/paused).

**The flash on the overall bar:** Between chunk completion and the next chunk's first progress event, `_updateOverall()` was called which displayed just the percentage without speed/ETA (since `_updateOverallWithSpeed` wasn't called). The text would flicker from `45% • 900MB / 2GB • 12MB/s • ~1m` to just `45% • 900MB / 2GB` then back. Now `_updateOverall()` preserves the last speed/ETA text via `this._lastSpeedText`, and `_updateOverallWithSpeed()` keeps 20 samples (up from 10) for smoother readings.

**Paused chunk completion:** When a file is paused mid-chunk, the chunk may still succeed on the server. The completion handler now parses the response to extract the server-confirmed offset, so progress isn't lost even though the file is now paused.

## v2.19.0 (2026-03-09)

### Feature: Chunked uploads — true pause/resume without data loss

Complete rewrite of the upload transport layer. Files now upload in **2 MB chunks** instead of a single XHR per file. This fixes all three reported issues:

**1. True pause/resume:**
- Pausing a file lets the current 2 MB chunk finish (takes ~1 second), then stops
- The `chunkOffset` is saved to IndexedDB after each chunk
- Resuming continues from the exact byte offset — no re-uploading
- Paused files show their progress: `paused 67%` with the bar preserved
- Resume after page reload works: IDB has the offset, the blob, and the upload ID

**2. Global pause works reliably:**
- Sets all `uploading` files to `paused` status
- The chunk loop checks `rec.status` before sending each chunk — if it's no longer `uploading`, it stops
- Resume sets all `paused` → `pending` and restarts the queue
- No XHR abort needed — the current chunk finishes naturally

**3. Focus overlay fixed:**
- Clicking upload panel buttons no longer triggers the "Click to activate keyboard" overlay
- The `focusout` handler checks if `document.activeElement` is inside `.rng-upload-panel`

**Server-side: new `chunk_upload` endpoint:**
- Receives: chunk blob + metadata (upload_id, ns, name, offset, total_size, is_last)
- Appends each chunk to a temp file: `{tmpdir}/mediaplus_chunks/{upload_id}.tmp`
- On last chunk: moves assembled file to DokuWiki media location, logs it
- Each chunk request is tiny (2 MB) — never hits PHP timeouts or memory limits
- `set_time_limit(120)` per chunk for safety

**No more XHR race conditions:**
- Only one XHR runs at a time (`_busy` flag + `_currentXhr` identity check)
- Status changes happen before any abort
- The chunk callback checks if the file is still `uploading` before proceeding
- `_advance()` replaces `_uploadNext()` — only picks up `pending` files when nothing is busy

**Architecture:**
- `_advance()` — finds next pending file, starts chunk loop
- `_sendNextChunk(idx)` — slices blob, sends chunk, processes result, loops or advances
- Each chunk: `File.slice(offset, offset + 2MB)` → FormData → XHR → response → increment offset → next chunk
- Progress tracks `chunkOffset + currentChunkProgress` for smooth bars

## v2.18.2 (2026-03-08)

### Fix: XHR race condition causing "network error" on pause/cancel

**The bug:** Pausing an active upload aborted its XHR, then immediately called `_uploadNext()` to start the next file. But the aborted XHR's `onreadystatechange` callback fires asynchronously — and it ran `self._activeXhr = null; self._activeIdx = -1;` which **clobbered the new upload's state**. The second file's XHR reference was lost, so pausing it couldn't abort it, and the third file started concurrently (two XHRs in flight), causing "network error".

**Four fixes applied:**

1. **`onreadystatechange` identity check:** The callback now checks `if (self._activeXhr === xhr)` before clearing state. If a new XHR has already started, the old callback leaves it alone.

2. **Status set before abort:** `abort()` can fire `onreadystatechange` synchronously in some browsers. Now `_toggleFileState`, `_cancelFile`, and `cancelAll` all set `rec.status` to 'paused'/'error' **before** calling `abort()`, so the callback's `if (rec.status !== 'uploading') return;` catches it immediately.

3. **Concurrency guard in `_uploadNext`:** Added `if (this._activeXhr) return;` at the top — if an XHR is already running, don't start another. Prevents double-uploads from overlapping `_uploadNext` calls.

4. **Progress event guard:** `xhr.upload.progress` handler checks `if (self._activeXhr !== xhr) return;` to ignore stale progress events from aborted XHRs.

## v2.18.1 (2026-03-08)

### Fix: Progress calculation no longer exceeds 100% or shows negative ETAs

**Root cause:** `_completedBytes()` was counting cancelled/error files as "completed" bytes. So cancelling a 500 MB file added 500 MB to the completed total without removing it from the denominator, pushing progress past 100% and making the ETA go negative.

**Fixes:**
- `_completedBytes()` now only counts files with status `done` (not `error`)
- New `_effectiveTotal()` returns the sum of non-error files only — cancelled files are excluded from the denominator entirely
- All progress display (overall bar, speed/ETA text, XHR progress handler) uses `_effectiveTotal()` instead of `totalBytes`
- Percentage clamped to `Math.min(100, ...)` everywhere
- ETA remaining clamped to `Math.max(0, ...)` — never negative
- Speed samples reset when cancelling, pausing active uploads, or reordering — prevents stale speed data from producing wrong ETAs
- `_moveFile` tracks `_activeIdx` correctly when swapping records
- `_finish` shows actual completed bytes instead of total

## v2.18.0 (2026-03-08)

### Feature: Full per-file upload controls — pause, cancel, reorder

Complete rewrite of the upload queue model. Instead of a linear `currentIdx` that walks through an array, the queue now scans for the next `pending` record each time it needs work. Each file can independently be in any state: `pending`, `paused`, `uploading`, `done`, `error`.

**Per-file buttons (▲ ▼ ⏸ ×):**

- **▲ / ▼ Move up/down:** Reorder pending and paused files in the queue. Can't move the actively uploading file or swap past it. Lets you prioritize which file uploads next.
- **⏸ Pause / ▶ Resume:** Pausing a pending file sets it to `paused` — the queue skips it and moves to the next `pending` file. Pausing the active file aborts its XHR and marks it `paused` (will restart from 0% on resume). Resuming sets it back to `pending`.
- **× Cancel:** Marks the file as `error: Cancelled`. If it was actively uploading, aborts the XHR. The queue moves to the next file.

**Global pause (⏸ in title bar):**

Now actually works — sets `globalPaused` flag which prevents `_uploadNext()` from picking up any new files. The currently uploading file finishes, then the queue stops. Resume clears the flag and restarts the queue.

**Queue model changes:**
- `_nextPendingIdx()` — finds the first `pending` record in the array (not just the next index)
- `_isFinished()` — true only when no records are `pending`, `uploading`, or `paused`
- `_refreshRow(idx)` — rebuilds a single row's DOM after state changes
- `_refreshAllRows()` — full rebuild (used after reorder)
- `_activeIdx` tracks which record is currently uploading (-1 when idle)
- XHR `onreadystatechange` checks `rec.status !== 'uploading'` to handle cancelled/paused files whose XHR was aborted

**Paused files show:** ⏸ icon, amber-colored status, ▶ button to resume.

## v2.17.2 (2026-03-08)

### Fix: 500 errors on large uploads + per-file cancel + pause fix

**500 error fix:** The PHP upload handler now calls `set_time_limit(0)` and bumps `memory_limit` to 512M at the start of `ajaxUpload()`. The `max_execution_time: 30s` in your php.ini was killing the script before a 500 MB file could finish processing. The plugin overrides this per-request so you don't need to edit php.ini (though increasing it globally is still recommended for reliability).

**Per-file cancel (×):** Each file in the upload queue now has its own cancel button. Clicking it:
- **Pending file:** Marks it as cancelled, skips it
- **Active file:** Aborts the XHR immediately, marks as cancelled, moves to next file
- **Done/error:** Button is hidden (nothing to cancel)

**Pause fix:** Button clicks on the title bar were being intercepted by the drag handler in some browsers. Now all buttons use explicit `stopPropagation()` on click, and the drag handler checks `e.target.closest('button')` instead of just `e.target.tagName`. Pause state now shows a yellow-tinted progress bar and clearer status: "⏸ Paused — 3 done, 2 remaining".

**Other fixes:**
- File row CSS grid updated from 4 to 5 columns to accommodate the per-file cancel button
- Active file shows × to cancel the in-flight upload
- Cancelled files show ✘ cancelled instead of generic error

## v2.17.1 (2026-03-08)

### Fix: No more duplicate upload entries + pause/cancel controls

**Duplicate fix:** `checkPendingUploads()` now skips entirely if an `activeUploadPanel` already exists. Previously, closing and reopening the media manager while uploads were running would call `checkPendingUploads` again, creating a second panel with duplicate entries from IDB.

**Pause (⏸):** Pauses the upload queue after the current file finishes. The button changes to ▶ (play) to resume. While paused, the stall timer is suppressed and the title shows "⏸ Paused". Resuming resets speed samples and continues from where it left off.

**Cancel (⏹):** Prompts for confirmation, then aborts the active XHR and marks all remaining pending files as cancelled/error in IDB. The panel stays visible showing which files completed and which were cancelled.

**Close (×) with running uploads:** If uploads are still running, closing the panel now asks "Hide upload panel? N file(s) will continue uploading in the background until page unload." The upload continues without the UI — it just can't be monitored. If cancelled first, close dismisses immediately.

**Other fixes:**
- `addRecords` resets cancel/pause state when adding new files to a finished or cancelled panel
- `_uploadNext` skips error records (from cancellation) in addition to done records
- Stall timer doesn't fire when paused or cancelled

## v2.17.0 (2026-03-08)

### Feature: Settings & server info panel (`:settings`)

Type `:settings` (or `:info` or `:config`) to view a detailed settings panel in the preview pane showing:

**Upload Limits:**
- Effective max upload size (the real limit you'll hit)
- PHP `upload_max_filesize` and `post_max_size` with byte values
- Plugin `upload_maxsize` override if set
- `max_execution_time`, `max_input_time`, `memory_limit`

**Storage:**
- Disk free / total space on the media partition
- Usage percentage

**Plugin Settings:**
- Current theme, external editor URI, toggle states for editor/usage/batch

**Server:**
- PHP version, DokuWiki version
- cURL availability (✔/✘)
- `allow_url_fopen` status

**Admin link:** If you're an admin/manager, a direct link to the DokuWiki admin config page.

**Upload tips:** Inline guidance for increasing PHP limits (`php.ini` settings, nginx `client_max_body_size`).

Scrollable with `j`/`k`, close with `q`/`Escape`.

## v2.16.1 (2026-03-08)

### Feature: Upload panel stacks multiple batches + proper theme support

**Stacking:** Starting a new upload while one is already running now appends the new files into the existing panel instead of opening a second one. The panel updates its file list, total size, and title. If the panel had already finished (showing "Done"), it restarts for the new files. Auto-close is cancelled when new files are added, and if minimized, it un-minimizes to show the new entries.

**Theme support:** The upload panel now inherits the active MediaPlus theme correctly. Added `.rng-upload-panel` and `.rng-upload-panel[data-theme="..."]` to all four theme selector blocks (Tokyo, Matrix, Purple, atari911). Theme changes via `T` key now propagate to the upload panel in real-time.

**Implementation:**
- `activeUploadPanel` singleton — only one panel exists at a time
- `UploadPanel.addRecords(records, onComplete)` — appends files to a running panel
- `onCompleteCallbacks[]` — each batch's completion handler fires when all uploads finish
- `close()` clears the singleton so the next upload creates a fresh panel

## v2.16.0 (2026-03-08)

### Feature: Persistent upload queue — uploads survive page navigation

Uploads are now backed by **IndexedDB**, so files that haven't started yet persist across page refreshes. When you reopen the media manager, it detects pending uploads and resumes automatically with the floating panel.

**How it works:**

1. **Queue to IDB:** When you start an upload, files are stored in IndexedDB (as blobs with metadata: namespace, filename, size, status)
2. **Panel reads from IDB:** The upload panel processes the IDB queue, marking each file as `done`/`error`
3. **Page dies mid-upload:** The file currently being uploaded is lost (XHR dies), but all pending files remain in IDB
4. **Reopen media manager:** `checkPendingUploads()` runs on init, finds pending records, resets any `uploading` → `pending`, and shows the panel with the remaining files
5. **Completed files show as done:** The resumed panel shows ✔ for already-completed files and picks up from where it left off
6. **Cleanup:** Done/error records are cleared from IDB after the batch completes

**New components:**

- `UploadDB` — IndexedDB wrapper with `addFiles`, `getAll`, `getPending`, `update`, `remove`, `clearDone`, `clearAll` methods
- `checkPendingUploads(ranger)` — called on Ranger init, resumes pending uploads
- `UploadPanel` now takes IDB records instead of raw File objects

**Limitations:**
- The file currently being uploaded when the page dies must re-upload from the beginning (no partial resume — would need server-side chunking)
- The `sectok` (CSRF token) must still be valid on resume — if your DokuWiki session expired, resumed uploads will fail with a permission error

## v2.15.1 (2026-03-08)

### Fix: Upload panel received empty file list

Setting `fileInput.value = ''` to reset the file picker was happening **before** passing the files to the `UploadPanel`. Since the `files` parameter was the live `FileList` reference from the `<input>` element, clearing the input emptied the list before the panel could read it. The panel then started with 0 files and immediately finished at "completed 0%".

Fixed by copying the `FileList` into a plain array before clearing the input.

## v2.15.0 (2026-03-08)

### Feature: Floating upload panel — uploads continue while you browse

File uploads now run in a **detached floating panel** in the bottom-right corner instead of blocking the media manager. You can:

- **Navigate** to other folders while files upload
- **Close the media manager** — uploads keep going
- **Browse files**, select, insert, delete — the upload runs independently
- **Minimize** the panel to a title bar if it's in the way
- **Drag** the panel by its title bar to reposition it

**Panel shows:**
- Title bar with current file name and overall percentage
- Overall progress bar with speed and ETA
- Per-file list with individual progress bars, icons (⏳ pending, ⬆ uploading, ✔ done, ✘ error)
- Stall detection (bar turns red if no progress for 15 seconds)

**Auto-close:** If all files succeed, the panel auto-closes after 8 seconds. If there are errors, it stays open so you can see which files failed.

**Page-leave protection** still active during uploads. The `onComplete` callback fires when all files are done, reloading the file list and pre-selecting the uploaded files.

Scrape uploads still use the inline progress bar since they're a single server-side operation.

## v2.14.2 (2026-03-08)

### Fix: Upload files sequentially instead of all-in-one POST

**The bug:** Uploading 5 files totaling 2+ GB sent them all in a single XHR request. Even though each file was under `upload_max_filesize`, the combined POST body exceeded `post_max_size`, causing the server to silently drop the connection. The progress bar showed overall bytes-to-socket (149 MB) then stalled — looking like 6% of 2+ GB.

**The fix:** `Ajax.upload()` now uploads files **one at a time** in sequence. Each file gets its own POST request, so a 500 MB file only needs 500 MB of POST capacity, not 2+ GB.

**Progress bar shows per-file info:**
```
Uploading [2/5] vacation_hd.mp4 — 67% (335 MB / 500 MB • 15.2 MB/s • ~11s)
```

**Benefits:**
- Each file stays within PHP's `post_max_size` / `upload_max_filesize`
- If one file fails, the rest still upload (errors collected per-file)
- Progress is more meaningful — you see which file is being uploaded
- Pre-flight check now only validates individual file sizes (no more false "total exceeds limit" warning)
- Speed/ETA calculations are more accurate since they track the overall stream

**Results array** still works the same — all per-file results are collected and processed together for pre-selection and status messages.

## v2.14.1 (2026-03-08)

### Feature: Smart upload progress with speed, ETA, size checks, and stall detection

**Pre-flight size check:** Before uploading, the client checks each file against the server's PHP `upload_max_filesize` / `post_max_size` limits (exposed via `phpMaxUpload` config). Files that exceed the limit are blocked with a clear message: `⚠ 2 file(s) exceed server limit of 128 MB: bigvideo.mp4 (2.1 GB)`. Also warns if the total POST size approaches the limit, suggesting smaller batches.

**Live speed & ETA:** The progress bar now shows rolling upload speed and estimated time remaining:
```
Uploading — 42% (149.4 MB / 356.2 MB • 12.3 MB/s • ~17s remaining)
```
Speed is calculated from a rolling window of the last 10 progress samples for smooth readings.

**Stall detection:** If no progress event fires for 15 seconds, the bar turns red/pulsing with a warning:
```
⚠ Upload may be stalled (18s no progress) — 149.4 MB sent
```
This catches silent server-side drops (e.g. nginx `client_max_body_size`, PHP timeout, connection reset). The bar turns back to normal if progress resumes.

**Error context:** Upload error messages now include the server limit: `Upload error: Server error (HTTP 413) (server limit: 128 MB)`

## v2.14.0 (2026-03-06)

### Feature: Wikipedia/Wikimedia-aware image scraper

Scraping Wikipedia pages now produces clean, deduplicated results instead of dozens of `220px-`, `300px-`, `800px-` duplicates.

**How it works:**
1. Fetches the page HTML and extracts all `upload.wikimedia.org` image URLs
2. Parses the Wikipedia thumbnail URL format (`/thumb/.../NNNpx-Filename.ext`) to extract the original filename and resolution
3. Groups all variants by original filename, keeping only the highest resolution version
4. Queries the **Wikimedia Commons API** (`imageinfo` endpoint) to upgrade each image to its full original resolution URL and dimensions
5. Filters out UI/icon images (arrows, lock icons, disambiguation graphics, flags, etc.)

**Downloads also fixed:** Wikipedia blocks hotlinking, so scrape uploads now send `Referer: https://en.wikipedia.org/` and use a wiki-friendly user agent when downloading from `wikimedia.org` or `wikipedia.org` domains.

**Applies to:** `wikipedia.org`, `wikimedia.org`, `mediawiki.org` URLs.

## v2.13.1 (2026-03-06)

### Feature: Message log with `L` (Shift+l)

Press `L` to view a scrollable log of all status messages from the current session, newest first. Each entry shows a timestamp and the message text. Useful for catching messages you missed — upload results, move confirmations, relink counts, errors, etc.

The log is displayed in the preview pane (same as help). Navigate with `j`/`k`, close with `L`/`q`/`Escape`/`h`. Also accessible via `:log` command.

Messages are recorded with timestamps via `showMsg()` and capped at 200 entries.

## v2.13.0 (2026-03-06)

### Feature: Upload progress bar with page-leave protection

A progress bar now appears at the bottom of the media manager during uploads:

**Regular file uploads (`u` / drag-drop):**
- Shows filled progress bar with percentage, bytes transferred, and total size
- Updates in real-time via XHR progress events
- Example: `Uploading — 42% (3.2 MB / 7.6 MB)`

**Scrape uploads (Enter in scrape mode):**
- Shows animated indeterminate bar (sliding gradient) since the server handles all downloads in a single request
- Example: `Downloading 12 images from source…`

**Page-leave protection:**
- While uploading, `beforeunload` event is registered so the browser shows a confirmation dialog if you try to close the tab or navigate away
- Automatically removed when the upload completes or fails

The progress bar sits between the status line and the help bar, using the theme's accent color at 35% opacity as the fill.

## v2.12.5 (2026-03-06)

### Fix: Preview pane scrolling no longer moves the whole browser window

Navigating with `j`/`k` in scrape, revision, and usage modes was calling `scrollIntoView()` on elements inside pane3, which also scrolled the entire browser viewport. Replaced all pane3 `scrollIntoView` calls with a new `_scrollInPane3(el, mode)` helper that calculates offsets and sets `pane3.scrollTop` directly — keeping the scroll contained within the preview pane.

Supports both `'nearest'` (only scrolls if element is out of view) and `'center'` modes. Scrape mode shows the cursor row and then adjusts so the preview thumbnail below it is also visible.

## v2.12.4 (2026-03-06)

### Fix: Reddit scraper uses client-side fetch (bypasses 403 blocks)

Reddit blocks all server-side requests (both cURL and file_get_contents) with 403 regardless of User-Agent or headers. The fix is to fetch from the **browser** instead — your browser has Reddit cookies and a genuine TLS fingerprint, so it's never blocked.

**How it works now:**

For Reddit URLs, `startScrape()` detects the domain and calls `_scrapeRedditClient()` which uses the browser's `fetch()` API to get the JSON directly. The full gallery parsing logic (media_metadata, gallery_data ordering, crossposts, single-image, preview fallback) is replicated in JavaScript.

If the client-side fetch also fails (e.g. CORS, private subreddit), it falls back to the server-side scraper.

Non-Reddit URLs still go through the server-side scraper as before.

**New methods:**
- `_scrapeRedditClient(url)` — client-side Reddit JSON fetch + parse
- `_handleScrapeResult(data)` — shared result handler for both paths

## v2.12.3 (2026-03-06)

### Fix: Reddit scraper uses cURL with browser-like headers

Reddit returns 403 Blocked for server-side `file_get_contents` requests regardless of User-Agent. Now uses cURL (when available) with a full Firefox browser fingerprint:

- **User-Agent:** `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0`
- **Accept/Accept-Language headers** matching a real browser
- **cURL preferred** over `file_get_contents` — handles TLS, redirects, and cookie negotiation better
- Falls back to `file_get_contents` with the same headers if cURL isn't installed

Image downloads during scrape upload also use cURL now, so the scraped Reddit images will actually download instead of getting blocked.

If cURL is not available on your server, the diagnostic notes will warn you.

## v2.12.2 (2026-03-06)

### Fix: Relink handles data plugin entries with pipe captions

Data plugin entries like `image = :ns:file.jpg|caption text` were not being relinked because the regex required the ID to be at end of line (`\s*$`). The `|caption` portion prevented the match.

Updated all three regex patterns (relink, grep search, usage search) to allow an optional `|anything` after the ID:
- Before: `=\s*(id)\s*$`
- After: `=\s*(id)\s*(?:\|.*)?$`

The pipe and everything after it (the caption) is captured in group 3 and preserved during replacement.

## v2.12.1 (2026-03-06)

### Fix: Reddit scraper — better User-Agent, raw_json, and debug diagnostics

Reddit was blocking requests with a generic user agent. Fixes:

- **User-Agent:** Now uses Reddit API-compliant format (`MediaPlus:DokuWiki:v1.0`)
- **`raw_json=1`:** Appended to JSON URL to prevent Reddit from HTML-encoding URLs in the response (no more `&amp;` in image URLs)
- **Multiple URL attempts:** Tries `old.reddit.com`, the original URL, and `www.reddit.com` — each with error logging
- **Crosspost handling:** Gallery posts that are crossposts now check `crosspost_parent_list` for the original post's `media_metadata`
- **`i.redd.it` fallback:** Single-image posts with `i.redd.it` URLs that lack file extensions are now handled
- **Debug notes:** When scraping returns no images, the preview pane shows diagnostic info: which URLs were attempted, HTTP errors, what data was found in the JSON, etc.

## v2.12.0 (2026-03-06)

### Feature: Reddit and Imgur gallery scraping

The scraper now has site-specific handlers for Reddit and Imgur, which serve images dynamically via JavaScript and can't be scraped from static HTML.

**Reddit:** Detects `reddit.com/r/.../comments/...` URLs and fetches the post's JSON API (`post.json`). Extracts images from:
- `media_metadata` — gallery/carousel posts with multiple images
- `gallery_data.items` — preserves carousel order, uses captions as filenames when available
- `url_overridden_by_dest` — single-image posts
- `preview.images` — fallback preview images

Reddit HTML-encodes URLs in its JSON (`&amp;` etc.) — the scraper decodes these before returning.

**Imgur:** Detects `imgur.com/a/` and `imgur.com/gallery/` album URLs and fetches the album data from Imgur's post API.

**Generic scraper refactored:** The original HTML scraper is now `scrapeGenericHtml()` and runs as a fallback when no site-specific handler matches. The main `ajaxScrape()` method dispatches to the right handler based on URL pattern.

## v2.11.2 (2026-03-06)

### Fix: Relink catches data plugin entries and table cell references

The relink, usage search, and affected page count now detect media references in three contexts:

1. **Standard embeds:** `{{:ns:file.jpg}}`, `{{ :ns:file.jpg?200|caption }}`
2. **Data plugin entries:** `image = :ns:file.jpg` (lines ending with `= :id`)
3. **Table cells:** `| :ns:file.jpg |`

Previously only `{{ }}` references were found, so data plugin fields like `image = :archives:warcraft:war2tod_1_.jpg` were missed during relink and usage detection.

All three search functions updated: `relinkPagesRecursive`, `grepPagesForMedia`, `searchPagesForMedia`.

## v2.11.1 (2026-03-06)

### Change: Proper cut/paste workflow for file moves

Reworked `yy`/`pp` to follow the standard ranger/vim file manager pattern:

**`yy` = cut (mark for move):**
- With files selected → cuts them all, clears selection, shows `[CUT N]` in status bar
- No selection → cuts the file under the cursor

**`pp` = paste (execute move):**
- Only works when files have been cut with `yy`
- Moves them to the current namespace
- Prompts to update page references (relink)

**`q`/`Escape` cascade updated:** filter → selection → **cut clipboard** → close

Previously `pp` tried to do both cut and paste in sequence which didn't work since navigating cleared the selection. Now the clipboard persists across navigation — cut files in one folder, navigate to the destination, paste.

Yank wiki syntax (the old `yy` behavior) is still available through `i` on a file without an editor context. New `yankSyntax()` method preserved for that fallback.

## v2.11.0 (2026-03-06)

### Feature: Automatic reference relinking after move/rename

When you move (`pp`) or rename (`r`) media files, the plugin now detects how many wiki pages reference the old path and prompts:

```
Moved 3. Update references in 12 page(s)? (y/n):
```

Pressing `y` triggers the `relink` endpoint which:
1. Scans all wiki page source files
2. Finds `{{ old:id }}`, `{{:old:id?params|caption}}`, and all syntax variations
3. Replaces the old media ID with the new one
4. Saves each modified page with a proper DokuWiki revision and the edit summary "MediaPlus: updated media references after move/rename"

**How references are found:**
- Primary: DokuWiki search indexer (`relation_media` key)
- Fallback: recursive grep with patterns matching all reference variations (with/without leading colon, bare filename)

**Safety:**
- Respects `AUTH_EDIT` — won't modify pages the user can't edit
- Each page save creates a proper revision (undoable via page history)
- Only modifies the media ID within `{{ }}` blocks — parameters, captions, and alignment are preserved
- Pressing `n` skips relinking entirely (move/rename still completes)

Works for both single renames and batch moves of multiple files.

## v2.10.4 (2026-03-06)

### Feature: Batch insert with `I` (Shift+i)

Press `I` with multiple files selected to insert them all at once. The insert dialog opens once showing the first file — whatever alignment, size, and link options you choose get applied to every selected file. All syntax strings are joined with newlines and inserted into the page in one shot.

If nothing is selected, `I` works like `i` for the current file.

**Key change:** `I` was previously "toggle preview pane". Preview toggle is now available via `:preview` command.

**New helper:** `_buildSyntaxForFile(file, opts)` generates DokuWiki media syntax for any file using a captured set of insert options, enabling the batch workflow.

### Difference between `i` and `I`:
- `i` — insert one at a time, auto-advances through selection
- `I` — insert ALL selected at once with the same options

## v2.10.3 (2026-03-06)

### Feature: Multi-select insert auto-advances through selected files

When multiple files are selected, pressing `i` now:
1. Opens the insert dialog for the current file
2. After inserting, deselects that file and automatically advances the cursor to the next selected file
3. Shows "X remaining (i to continue)" so you can keep pressing `i`
4. After the last selected file is inserted, stays open with "All selected files inserted"

The `K` (keep-open) toggle is **not required** for multi-select — the manager always stays open while there are more selected files to go. `K` only determines what happens after all selected files are done (or when inserting a single unselected file): K on = stay open, K off = close.

## v2.10.2 (2026-03-06)

### Feature: Scraped and uploaded files are pre-selected after upload

After scraping and uploading images, the uploaded files are now automatically selected (highlighted) in the file list with the cursor on the first one. The status bar message says "press i to insert" as a reminder. This also applies to regular multi-file uploads — uploading 3+ files now pre-selects all of them instead of just moving the cursor to the first.

Uses a new `_pendingSelectMulti` mechanism in `loadCurrent` that matches an array of IDs against the loaded items and marks them all as selected.

## v2.10.1 (2026-03-06)

### Fix: Scrape mode scrolls to keep cursor and preview image visible

The cursor row and its thumbnail preview were rendering below the visible area of the preview pane when navigating with `j`/`k`. Now the cursor row is scrolled to center (`block: 'center'`), giving room for the preview image below it to also be visible.

## v2.10.0 (2026-03-06)

### Feature: Image scraper — pull images from any web page

Press `S` (Shift+s) or type `:scrape <url>` to fetch a web page and extract all images from it. The scraper finds images from `<img>` tags, `srcset` attributes, `og:image` meta tags, and CSS `background-image` URLs. Results appear in a navigable list in the preview pane.

**Scrape mode key bindings:**
- `j`/`k` — navigate through found images (cursor shows thumbnail preview)
- `Space` — toggle select on current image, move down
- `Ctrl+A` — select all images
- `Enter` — upload all selected images to the current namespace
- `q`/`Escape` — exit scrape mode

**Server-side:**
- `scrape` endpoint fetches the URL, parses HTML, resolves relative URLs, deduplicates, and filters to image file extensions. Skips data URIs and tracking pixels.
- `scrape_upload` endpoint downloads each selected image and saves it to the current namespace. Won't overwrite existing files (auto-increments filename). Logs each upload with the source hostname in the media changelog.

**Smart URL resolution:** Handles protocol-relative URLs (`//`), absolute paths (`/`), relative paths, and `<base href>` tags. Follows redirects.

Status bar shows `[SCRAPE]` and selection count while active.

## v2.9.2 (2026-03-06)

### Fix: File icons render in full color instead of monochrome

Emoji file icons were being rendered as monochrome glyphs tinted by the theme's text color. Two fixes applied:

**CSS:** Icon spans (`.rng-icon`, `.fv-audio-icon`, `.fv-generic-icon`) now use `font-family: 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif` and `color: initial !important` to force native color emoji rendering regardless of theme text color.

**JS:** All emoji characters now include the VS16 variation selector (`\uFE0F`) which tells the renderer to use the color presentation instead of text presentation. Added more file type icons for spreadsheets, presentations, and code files.

## v2.9.1 (2026-03-06)

### Fix: Keyboard zoom anchors to viewport center

Pressing `+`/`-` to zoom in the FileViewer now keeps the viewport center fixed. Previously, `zoomBy` only changed the zoom level without adjusting the pan offset, so the zoom always pulled toward the image's transform origin regardless of where you'd panned. Now the pan offset is scaled proportionally (`panX * newZoom/oldZoom`) so whatever you're looking at stays centered. Mouse wheel zoom was already correct (it anchors to the pointer position).

## v2.9.0 (2026-03-06)

### Feature: Generic "Open With" — any file type, any app

New `openwith:` protocol handler replaces the Paint.NET-specific `paintdotnet:` handler. One script, one registry entry, all file types:

- **.jpg/.png** → opens in your default image editor
- **.xlsx** → opens in Excel
- **.zip** → opens in your archive manager
- **.pdf** → opens in your PDF editor
- Any other type → opens with whatever Windows has registered

**How it works:** The script downloads the file, checks the extension, and calls `Start-Process $tempFile` which lets Windows pick the right application based on file associations. After the app closes, it checks for changes and uploads back to the wiki.

**Optional per-extension overrides:** Edit the `$overrides` hashtable at the top of the script to force specific extensions to open in specific programs:
```powershell
$overrides = @{
    ".png"  = "C:\Program Files\paint.net\paintdotnet.exe"
    ".xlsx" = "C:\Program Files\Microsoft Office\root\Office16\EXCEL.EXE"
}
```

**New files in `extras/`:**
- `open-with-default.ps1` (v2.0.0) — generic handler
- `openwith-protocol.reg` (v2.0.0) — registers the `openwith:` scheme

**Setup:**
1. Save `open-with-default.ps1` to `C:\MediaPlus\`
2. Edit path in `openwith-protocol.reg`, double-click to import
3. Set plugin External Editor to `openwith:{url}`

The old `paintdotnet:` handler files are still included for backwards compatibility.

## v2.8.7 (2026-03-06)

### Change: Replace built-in `e` editor button with `E` external editor in FileViewer

The `e` button and key binding for the built-in canvas image editor have been removed from the FileViewer topbar. Replaced with the `E` button for the external editor (e.g. Paint.NET), which is more useful for real editing work. The built-in editor is still accessible via `:edit` from command mode if needed.

Hints updated to remove `e:edit`. Download button tooltip now shows `[D]`.

## v2.8.6 (2026-03-06)

### Fix: Directory deletion with `dd`

`dd` now works on directories (namespaces). Previously, `ajaxDelete` only handled files via `mediaFN()` — for directories the path didn't resolve to a file, so it returned "not found".

Now checks if the target is a directory in the media filesystem. Empty directories (and directories containing only empty subdirectories) are deleted recursively via `deleteEmptyDir()`. Directories that contain files return "Directory not empty" — you need to delete the files first.

The delete confirmation prompt also now shows the item name instead of just "1 item(s)".

## v2.8.5 (2026-03-06)

### Fix: Help screen scrolling and close with h/←

Scrolling wasn't working because it was targeting `previewContent` (the inner div) instead of `pane3` (the scrollable pane with `overflow-y: auto`). Fixed to scroll the correct element.

Also added `h` and `←` as ways to close help and return to the file list, consistent with the "go back" pattern used elsewhere.

Pane scrolls to top when help opens.

## v2.8.4 (2026-03-06)

### Feature: Keyboard scrolling in help screen

While help is open, `j`/`k`/`↑`/`↓` scroll the preview pane by 40px. `PageDown`/`Space` and `PageUp` scroll by ~80% of the visible height. `g`/`Home` jump to top, `G`/`End` jump to bottom. All other keys are still blocked — only `?`/`q`/`Escape` close help.

## v2.8.3 (2026-03-06)

### Fix: Help screen now closeable with `?`, `q`, or `Escape`

The help screen rendered in the preview pane but had no way to dismiss it — pressing `?` just re-rendered it and `q` fell through to the normal cascade. Now `showHelp` tracks a `helpOpen` flag, `?` toggles it on/off, and while help is open all other keys are blocked except `?`/`q`/`Escape` which close it and return to the normal file preview.

## v2.8.2 (2026-03-06)

### Feature: Keep-open toggle after file insertion

Press `K` (Shift+k) to toggle "keep open" mode. When enabled:

- After inserting a file via the insert dialog (`i` / `Enter`), the media manager stays open instead of closing, showing "Inserted — manager kept open (K to toggle)"
- Status bar shows `[KEEP]` as a reminder
- Off by default — normal behavior closes the manager after insertion

Useful for inserting multiple files into a page without re-opening the manager each time.

## v2.8.1 (2026-03-06)

### Feature: Smarter q/Escape cascade and Ctrl+A select all

**`q` and `Escape` now cascade through three levels:**
1. If a `/` search filter is active → clears the filter
2. If items are selected → deselects all (shows "Selection cleared")
3. If in popup mode → closes the media manager
4. If in full-page mode with nothing to clear → no-op

**`Ctrl+A`** selects all items in the current folder (files and directories). Shows a count message. `a` without Ctrl still opens the mkdir prompt.

## v2.8.0 (2026-03-06)

### Fix: Batch zip filename — use server hostname as fallback

`$conf['title']` was empty at the early `ACTION_ACT_PREPROCESS` hook point, causing the fallback `download` to be used. Now checks `$conf['title']` first, then falls back to `$_SERVER['SERVER_NAME']` (e.g. `atari911.net` → `atari911_net`), then `media` as a last resort.

## v2.7.9 (2026-03-06)

### Fix: Batch zip filename uses site title

The zip download filename now uses the wiki's site title (`$conf['title']`) instead of "mediaplus". For example, on atari911.net the file would be named `atari911_net_20260306_120000_5files.zip`. Special characters are sanitized to underscores.

## v2.7.8 (2026-03-06)

### Feature: Batch download as zip

Press `D` (Shift+d) in the main file list to download:

- **No selection** → downloads the single file under the cursor directly
- **One file selected** → downloads that file directly
- **Multiple files selected** → creates a server-side zip and downloads it

The zip preserves namespace paths as folder structure (e.g. `disney/castle.jpg`). Uses the existing token infrastructure — JS requests a `batch_dl_token` via AJAX, server validates read access for each file and stores the ID list in a single-use 2-minute token, then the browser is redirected to `?do=mediaplus_batch_dl&token=xxx` which streams the zip.

**Server-side:**
- New `batch_dl_token` AJAX endpoint — accepts array of IDs, validates `AUTH_READ` on each
- New `serveBatchDownload` handler — creates a temporary `ZipArchive`, streams it to the browser, cleans up

Also works in the FileViewer (`D` downloads the currently viewed file).

## v2.7.7 (2026-03-06)

### Feature: Download key in FileViewer

Press `D` (Shift+d) in the FileViewer to download the current file. Works for all file types — images, PDFs, zips, etc. Also works in the PDF-specific key handler. Hint bar updated to show `D:download`.

## v2.7.6 (2026-03-06)

### Fix: Disable q/Escape close behavior in full-page mode

In full-page mode (`do=media`), pressing `q` or `Escape` (with no active filter) previously called `close()`, which blurred the container and triggered the "Click or hover to activate keyboard" overlay — confusing since there's nothing to close. Now `q`, `Escape`, and `:quit` are no-ops in full-page mode. They still work normally in popup mode. `Escape` still clears an active search filter in both modes.

## v2.7.5 (2026-03-06)

### Removed: Wiki theme

The `wiki` theme has been removed entirely. It attempted to inherit colors from DokuWiki's `style.ini` at runtime via `--dw-*` CSS custom properties, but this approach was fragile — it depended on output buffering timing, CSS bundler ordering, and template-specific variable names. The dedicated `atari911` theme is the better pattern for site-specific theming.

**Removed:**
- Wiki theme CSS block and all `[data-theme="wiki"]` override rules (~80 lines)
- `getTemplateColors()` PHP method that parsed `style.ini`
- `MEDIAPLUS_DW_COLORS` JS global and all `--dw-*` injection code in `applyTheme()` and `applyThemeToElement()`
- `wiki` from theme arrays, config dropdown, help text, and command list

**Available themes:** tokyo (default), matrix, purple, atari911.

### Improved: Selection indicator more pronounced

Selected rows now have a left accent border (`border-left: 2px solid`), bold filename, and slightly brighter background across all themes.

## v2.7.4 (2026-03-06)

### Feature: Global search across all namespaces

The `/` search now finds files across the entire wiki, not just the current folder. As you type:

1. **Instant local filter** — immediately narrows the current directory listing (as before)
2. **Debounced global search** — after 300ms, fires an AJAX request to search all namespaces server-side via `stripos` filename matching
3. **Merged results** — local matches appear first, followed by cross-namespace matches (deduplicated by ID)

**Visual changes:**
- Global results show a muted namespace path prefix before the filename (e.g., `disney/` before `castle.jpg`)
- Status bar shows total match count plus how many are from other folders

**Navigation:**
- Press `Enter` on a local result → opens it as before (viewer or insert)
- Press `Enter` on a global result → navigates to that file's namespace and selects it

**Server-side:** Search depth increased from 10→20, result limit from 200→500.

## v2.7.3 (2026-03-06)

### Fix: Usage page URLs — stop encoding colons in page IDs

Pressing Enter in usage mode opened `doku.php?id=disney%3Apage` — the `encodeURIComponent` call was encoding colons, which some DokuWiki configurations don't resolve properly. Now passes the page ID directly with only spaces converted to underscores. First page worked because DokuWiki cached the decoded ID; subsequent ones with different namespace depths failed.

### Fix: Config present: false console warning

The bundled `lib/exe/js.php` was being parsed before the inline `<script>` in `<head>` that sets `window.MEDIAPLUS_CONF`. Moved the config check to fire at DOMContentLoaded when the inline script is guaranteed to have executed.

### Fix: Defensive indexer calls in usage search

Wrapped `idx_get_indexer()->lookupKey()` in try/catch for both `\Exception` and `\Error` — if the indexer throws, the grep fallback now runs instead of a fatal error. Also added `is_string()` check on returned page IDs.

## v2.7.2 (2026-03-06)

### Fix: Usage search — use DokuWiki search indexer

The previous usage detection used a regex grep across all page files, which missed references with leading colons (`{{:ns:file.jpg}}`), alignment spaces (`{{ ns:file.jpg }}`), and relative paths within the same namespace. This meant most real-world media references were invisible.

**Fix:** Now uses DokuWiki's built-in search indexer (`idx_get_indexer()->lookupKey('relation_media', $id)`) as the primary lookup. The indexer tracks all media references parsed during page rendering, regardless of syntax variations.

Falls back to an improved grep search if the indexer returns nothing — the fallback regex now handles leading colons, alignment spaces, and bare filenames within namespaces. Depth limit raised from 10 to 15.

## v2.7.1 (2026-03-06)

### Feature: Keyboard-navigable page usage browser

Press `U` (Shift+u) on any file to see which pages link to it, with full keyboard navigation. Also accessible via `:usage`.

**Key bindings in usage mode:**
- `j`/`k` — move through the page list
- `Enter`/`l` — open the selected page in a new tab
- `g`/`G` — jump to first/last
- `q`/`Escape`/`h` — exit back to normal navigation

Each row shows the page title (bold) and the page ID below it. Clicking a row also opens the page. Status bar shows `[USAGE]` while in the mode.

Replaces the previous static `:usage` display that required clicking links manually.

## v2.7.0 (2026-03-06)

### Feature: Restore old revisions with `cc` in archive mode

While browsing revisions (`A` key), press `cc` on an old revision to restore it as the current version. Prompts for confirmation. The current version is saved to the attic first (so no data is lost), then the selected revision is copied into place. Uses `DOKU_CHANGE_TYPE_REVERT` for the changelog entry.

**Key bindings in revision mode:**
- `cc` — restore selected revision as current (requires `AUTH_UPLOAD`)
- `dd` — delete selected old revision (requires `AUTH_DELETE`)
- `Enter`/`l` — view selected revision
- `j`/`k` — navigate
- `q`/`Escape` — exit

New AJAX endpoint `restore_revision` added to `writeActions`.

## v2.6.9 (2026-03-06)

### Feature: Delete old revisions with `dd` in archive mode

While browsing revisions (`A` key), press `dd` to delete the selected old revision. Prompts for confirmation. Cannot delete the current version — only attic (old) revisions. Requires `AUTH_DELETE` permission. The revision is removed from the list in-place; if no more old versions remain, revisions mode exits automatically.

New AJAX endpoint `del_revision` added to `writeActions` (requires security token).

### Cleanup: PowerShell helper script (v1.2.0)

Removed all debug output. Window auto-closes on successful upload (1 second delay). Only stays open with a prompt on errors. Registry handler updated to remove `-NoExit` flag.

## v2.6.8 (2026-03-06)

### Fix: Fatal error on upload — remove undefined `getRevisions()` call

The token-based upload handler called `getRevisions()` as a standalone function, which doesn't exist in DokuWiki. It was a leftover from early development that should have been removed. The `addMediaLogEntry()` call already handles the changelog entry, so the line was simply dead weight that caused a fatal error after the file was successfully written. Removed.

## v2.6.7 (2026-03-06)

### Feature: Keyboard-navigable revision history

Pressing `A` now enters a **revisions mode** — the preview pane shows the version list with a highlighted cursor row, and keys are remapped:

- `j/k` / `↑/↓` — move cursor through revisions
- `Enter` / `l` — open the selected revision in the FileViewer
- `g` / `G` — jump to first / last revision
- `Escape` / `q` / `h` — exit revisions mode and return to normal file navigation

Status bar shows `[REVISIONS]` while in this mode. Clicking a row also works. The cursor row uses the `--rng-bg-cursor` color and scrolls into view automatically.

## v2.6.6 (2026-03-06)

### Fix: External editor upload — flush output buffers, fix hook ordering

The upload endpoint was returning HTTP 200 with DokuWiki HTML wrapping the JSON response, because:
1. `$event->preventDefault()` was placed after `exit;` calls (never reached)
2. DokuWiki's template engine may have started output buffers before the hook fired

**Server fix:** `handleTokenDownload` now calls `preventDefault()` and clears all output buffers (`while(ob_get_level()) ob_end_clean()`) before dispatching to the download/upload handler.

**Script fix (v1.1.2):** Prints raw response body for debugging, and attempts to extract JSON from HTML-wrapped responses as a fallback.

## v2.6.5 (2026-03-06)

### Fix: External editor upload — binary-safe multipart POST

The PowerShell helper script's upload was corrupting binary image data by converting file bytes through iso-8859-1 string encoding to build the multipart body manually. Replaced with .NET `HttpClient` + `MultipartFormDataContent` + `StreamContent`, which handles binary payloads correctly without any encoding round-trip.

**Script changes (v1.1.1):**
- Upload uses `System.Net.Http.HttpClient` with `MultipartFormDataContent`
- File sent as `StreamContent` directly from disk — no byte-to-string conversion
- HTTP status code displayed for easier debugging on errors

## v2.6.4 (2026-03-06)

### Feature: Media revision history viewer

Press `A` (Shift+a) on any file to view its version history in the preview pane. Also accessible via `:revisions`, `:revs`, or `:archive` commands.

**What it shows:**
- Chronological list of all revisions (current + old)
- Date, size, username, and edit summary for each version
- Thumbnail preview for image revisions
- Current version highlighted with accent-colored left border and "current" badge
- Click any revision to open it in the FileViewer for full-size viewing

**Server-side:**
- New `revisions` AJAX endpoint using DokuWiki's `MediaChangeLog` API
- Returns up to 50 revisions with metadata (timestamp, size, user, summary)
- Each revision includes direct URLs for viewing and thumbnail generation
- Respects ACL — requires `AUTH_READ` on the media file

**Localization:** Added `rev_title`, `rev_current`, `rev_none`, `rev_hint` lang strings.

## v2.6.3 (2026-03-06)

### Feature: External editor round-trip — auto-upload on save

The external editor flow now supports a full round-trip: download → edit in Paint.NET → upload back to DokuWiki automatically.

**How it works:**
1. Press `E` — plugin generates both a download token (2 min) and an upload token (30 min)
2. Both URLs are passed to the helper script via the `paintdotnet:` protocol, separated by `|`
3. Script downloads the file, records its SHA-256 hash, launches Paint.NET, and **waits for it to close**
4. On exit, script compares the hash — if unchanged, skips upload
5. If modified, POSTs the file to the `?do=mediaplus_ul` endpoint using the upload token
6. Server validates the token, saves a DokuWiki media revision of the old file, writes the new file, and logs the change

**Server-side:**
- `ajaxDlToken` now also generates an upload token if user has `AUTH_UPLOAD` permission
- New `?do=mediaplus_ul` endpoint accepts multipart file upload with token auth
- Token validation refactored into shared `consumeToken()` method
- Proper media revision created via `media_saveOldRevision()` before overwrite
- Change logged to DokuWiki media changelog

**PowerShell script (v1.1.0):**
- Parses `downloadUrl|uploadUrl` format from protocol handler argument
- Records file hash before and after editing for change detection
- Uses `-PassThru` and `WaitForExit()` to block until Paint.NET closes
- Multipart/form-data upload with `Invoke-WebRequest`
- Stays open with `Read-Host` at the end so you can see the result

## v2.6.2 (2026-03-06)

### Fix: External editor — token-based auth for downloads

DokuWiki's `fetch.php` requires session cookies, which external programs don't have, resulting in 403 Forbidden errors. The plugin now generates a short-lived, single-use download token:

1. User presses `E` → JS requests a token via AJAX (`dl_token` endpoint)
2. Plugin generates a random 16-byte token, stores it in cache with 2-minute expiry
3. JS opens `paintdotnet:{tokenUrl}` where the URL points to `doku.php?do=mediaplus_dl&token=xxx&media=yyy`
4. PowerShell script downloads from the token URL — no cookies needed
5. Plugin validates the token (single-use, time-limited, media-ID-bound) and serves the raw file
6. Token is deleted immediately after use

**Server-side changes:**
- New `ACTION_ACT_PREPROCESS` hook intercepts `?do=mediaplus_dl` requests
- Token files stored in DokuWiki cache dir, auto-cleaned on use
- Tokens are tied to the specific media ID and the requesting user

**Client-side changes:**
- Both `Ranger.openExternalEditor()` and `FileViewer.openExternal()` now request a token before opening the URI

## v2.6.1 (2026-03-05)

### Fix: External editor — add download helper for desktop apps

Desktop applications like Paint.NET expect local file paths, not URLs. When a URI protocol handler passes a URL directly, the app tries to interpret it as a filesystem path (e.g. `C:\WINDOWS\system32\https:\...`).

**New:** `extras/` folder with ready-to-use helper files:
- `open-in-paintdotnet.ps1` — PowerShell script that downloads the media file to `%TEMP%\MediaPlus\`, then opens it in Paint.NET. Handles DokuWiki `fetch.php?media=` URL patterns and standard direct-link URLs.
- `paintdotnet-protocol.reg` — registers the `paintdotnet:` URI scheme in Windows, pointing to the PowerShell helper.

**Setup:**
1. Save `open-in-paintdotnet.ps1` somewhere permanent (e.g. `C:\MediaPlus\`)
2. Edit `paintdotnet-protocol.reg` to match that path, then double-click to import
3. In DokuWiki Admin → MediaPlus config, set External Editor to `paintdotnet:{url}`

The plugin's `{url}` placeholder percent-encodes the file URL; the PS script decodes it before downloading.

## v2.6.0 (2026-03-05)

### Feature: External editor support

New admin setting `external_editor` — a URI template that lets you open the currently selected file in a desktop application. The placeholder `{url}` is percent-encoded; `{url:raw}` is inserted verbatim.

**Usage:** Set the URI template in Admin → Configuration → MediaPlus, e.g.:
- `paintdotnet:{url}` (requires a registered protocol handler for paint.net)
- `gimp:{url}` (if GIMP protocol handler is registered)
- `https://my-editor.example.com/open?file={url}` (web-based editor)

**Key bindings:**
- `E` (Shift+e) in the main Ranger file list → opens the file under the cursor
- `E` (Shift+e) in the FileViewer → opens the currently viewed file
- A ↗ button also appears in the FileViewer topbar when the setting is configured

On Windows, register a custom URI protocol handler to map a scheme like `paintdotnet:` to the paint.net executable. The plugin passes the full media URL as the argument.

## v2.5.9 (2026-03-05)

### Feature: Fullscreen toggle in FileViewer

Press `f` to expand the FileViewer dialog to fill the entire viewport, and `f` again to return to the default windowed size. Works for all file types including images, PDFs, text, and video/audio. A topbar button is also provided (⤢ / ❐). The transition animates smoothly via CSS. Available in both the standard key handler and the PDF-specific key handler.

## v2.5.8 (2026-03-05)

### Fix: Cursor returns to exited folder when navigating to parent

When pressing `h` / `←` / clicking `..` to go up a directory, the cursor now lands on the folder you just left instead of resetting to the top of the list. Uses the existing `_pendingSelect` mechanism — `goParent()` saves `currentNs` before navigating, and `loadCurrent()` matches it against the loaded item list to position the cursor.

## v2.5.7 (2026-03-05)

### New theme: atari911.net

Added a dedicated hardcoded theme for the atari911.net wiki, mapping its `style.ini` palette directly to `--rng-*` variables instead of relying on runtime `--dw-*` CSS var inheritance:

- `text` (`#00cc07`) → `--rng-fg`, `--rng-fg-bright`
- `text-neu` (`#f0b460`) → `--rng-fg-muted`, `--rng-status-dim`
- `background` (`#202020`) → `--rng-bg`, `--rng-status-fg`
- `existing` (`#ffb570`) → `--rng-accent`, `--rng-green`, `--rng-status-bg`
- `highlight` (`#9d00e6`) → `--rng-accent2`, `--rng-red`
- `border` (`#9d50e6`) → `--rng-border`

Background and border variants derived from base palette. Available in the theme cycler (`T` key), `:theme atari911` command, and admin config dropdown.

## v2.5.6 (2026-03-05)

### Fix: Wiki theme — correct DokuWiki style.ini variable mappings

The wiki theme now properly maps all template color variables from `style.ini` instead of falling back to hardcoded values or incorrect `--dw-*` sources.

**Changes:**
- `--rng-fg-muted` / `--rng-status-dim`: now use `--dw-text-neu` (was `--dw-text-alt`), mapping to `__text_neu__` in style.ini
- `--rng-accent2` / `--rng-red`: now use `--dw-highlight` (was `--dw-missing` / hardcoded), mapping to `__highlight__` — covers templates where `__missing__` is undefined
- `--rng-green`: now uses `--dw-existing` (was hardcoded `#2e7d32`), mapping to `__existing__` in style.ini
- `--rng-status-fg`: now uses `--dw-background` (was hardcoded `#fff`), mapping to `__background__` — ensures status bar text contrasts properly on dark templates

All fallback values preserved for templates that lack these variables.

## v2.5.5 (2026-03-05)

### Fix: Wiki theme — nuclear approach to grey text

Previous fixes tried element-by-element overrides, but DokuWiki's CSS bundler (`lib/exe/css.php`) concatenates all plugin CSS into one file and may reorder rules. Base styles with explicit color declarations (e.g. `.rng-perms { color: var(--rng-fg-muted) }`) would end up AFTER the wiki theme overrides in the bundled output, winning despite lower source specificity.

**Nuclear fix:** Single wildcard rule with `!important`:
```css
.rng[data-theme="wiki"] * { color: var(--rng-fg) !important; }
```

This forces every element inside the wiki-themed container to use the template text color, regardless of CSS source order, specificity conflicts, or bundler reordering. Then specific elements are overridden back:
- Filenames/dirs → accent (link) color
- Labels → accent color
- Status bar → status foreground color
- Errors → red
- Fuzzy highlights → accent2
- Insert dialog active options/buttons → status foreground

Same `[data-theme="wiki"] *` treatment applied to `.fv-dialog` and `.ins-dialog`.

## v2.5.4 (2026-03-05)

### Fix: Wiki theme — blanket fix for all grey text

Previous approach was whack-a-mole — fixing individual elements one by one while grey fallbacks in `var(--rng-fg, #a9b1d6)` throughout the CSS kept leaking through on unfixed elements.

**New approach:** Explicit `color: var(--rng-fg)` on every text-bearing element in the wiki theme via a single grouped selector covering: `.rng-row`, `.rng-marker`, `.rng-perms`, `.rng-size`, `.rng-date`, `.rng-icon`, `.rng-preview-meta`, `.rng-preview-line`, `.rng-loading`, `.rng-empty`, `.rng-sort`, `.rng-filter`, `.rng-helpline`, `.rng-cmd-input`, `.rng-cmd-prefix`, etc.

Only three categories get distinct colors:
- **Filenames/dirs** → `--rng-accent` (link color, via `!important` to override base styles)
- **Labels** → `--rng-accent` (preview pane field names)
- **Dim/empty** → `--rng-fg-muted`

Also added wiki theme overrides for FileViewer and InsertDialog dialogs.

## v2.5.3 (2026-03-05)

### Fix: Wiki theme — selected row text grey, preview pane values grey

**Selected/cursor rows:** Text was falling back to `--rng-fg-bright` which in the wiki theme resolves to generic template text — visually similar to unselected text or grey. Now cursor and selected rows use bold `--rng-accent` (link color) for filenames, and `--rng-fg-bright` for metadata fields (perms, size, date). Selected row markers use accent color.

**Preview pane (right panel):** The label text (File:, Type:, Size:, etc.) used `--rng-accent` and looked correct, but the actual values inherited the container's `color` which was unset or falling back to Tokyo Night grey. Added explicit `color: var(--rng-fg)` on `.rng-preview-meta`, `.rng-preview-meta div`, and `.rng-preview-line` for the wiki theme.

**Also fixed for wiki theme:**
- `.rng-perms` and `.rng-date` columns now use `--rng-fg` instead of `--rng-fg-muted` (which was resolving to a barely-visible grey on light backgrounds)
- `.rng-size` uses `--rng-accent` to stand out
- `.rng-dim` and `.rng-preview-empty` use `--rng-fg-muted`

## v2.5.2 (2026-03-05)

### Fix: Wiki theme filenames not matching folder color

Filenames used `--rng-fg` (generic text color from template) while folders used `--rng-accent` (link color). In a wiki context, media files are links — they should use the link color too. Added wiki-theme-specific CSS overrides:
- `.rng[data-theme="wiki"] .rng-fname` → uses `--rng-accent` (link color)
- Cursor row filenames still brighten to `--rng-fg-bright` for visibility
- Selected row filenames still use `--rng-accent2` for the selection highlight

This only affects the wiki theme — the dark themes (Tokyo, Matrix, Purple) keep their distinct file vs directory colors.

## v2.5.1 (2026-03-05)

### Fix: Wiki theme not applying colors to most text

**Root cause (two issues):**

1. **Left pane folders missing `.rng-dirname` class.** `renderPane1()` generated `<span class="rng-fname">` without adding `rng-dirname`, so folder names got the generic `--rng-fg` color instead of `--rng-accent` (the wiki link color). Now both pane1 folders and the `..` entry get `rng-dirname`.

2. **`--dw-*` CSS variables never reaching the elements.** The PHP tried to inject them via `$event->data['style'][]` in the `TPL_METAHEADER_OUTPUT` hook, but not all DokuWiki templates support `_data` on style entries — so the `:root { --dw-text: ... }` CSS block was silently dropped.

**Fix:** Completely changed the injection approach:
- PHP now passes template colors as `window.MEDIAPLUS_DW_COLORS = {...}` alongside the existing config/lang JS injection (which is proven to work)
- When the wiki theme is selected, `applyTheme()` iterates over the color map and calls `element.style.setProperty('--dw-' + key, value)` directly on the `.rng` container element
- This guarantees the CSS variables are set exactly where they need to cascade from
- A new `applyThemeToElement()` utility function does the same for FileViewer and InsertDialog dialogs (which are appended to `<body>`, outside the `.rng` tree)
- When switching away from wiki theme, all `--dw-*` inline properties are cleaned up

## v2.5.0 (2026-03-05)

### New: Theme System with 4 Built-in Themes

**Themes:**
- **Tokyo Night** (default) — dark blue-gray with purple accent, the original look
- **Matrix** — black background with phosphor green (#00ff41), full terminal hacker aesthetic
- **Purple** — deep purple/violet palette with pink and lavender accents
- **Wiki** — inherits your DokuWiki template's colors from `style.ini`, renders as a clean light or dark theme matching your wiki. Falls back to a default light theme if template colors aren't available.

**How to switch themes:**
- Press `T` (shift+t) to cycle through themes
- `:theme matrix` / `:theme purple` / `:theme wiki` / `:theme tokyo` to set directly
- Click the theme indicator in the header bar (shows current theme name with ◐ icon)
- Set a default in DokuWiki admin: Configuration → MediaPlus → Default theme

**Implementation:**
- All colors refactored from hardcoded hex values into CSS custom properties (`--rng-bg`, `--rng-accent`, `--rng-fg-muted`, etc. — 21 variables)
- Theme definitions are pure CSS `[data-theme="..."]` selectors — no JavaScript color manipulation
- Theme persists across sessions via `localStorage('mediaplus_theme')`
- Admin config `default_theme` sets the initial theme when no user preference is saved
- FileViewer and InsertDialog dialogs inherit the current theme (read from localStorage on open)
- Wiki theme reads DokuWiki's template `style.ini` `[replacements]` section and injects `--dw-*` CSS custom properties on `:root` via PHP

**CSS architecture:**
- Theme variables cascade to all child elements including `.rng`, `.fv-dialog`, and `.ins-dialog`
- Fallback values on every `var()` reference ensure no unstyled flash if variables are missing
- `--rng-font` per theme: Matrix uses Fira Code, Wiki uses `inherit` to match the template, others use JetBrains Mono

## v2.4.4 (2026-03-05)

### Fix: PDF — stopped fighting iframe focus, locked background scroll instead

**What was happening:** Every keyboard-based approach to scroll PDFs (iframe.focus on load, contentWindow.scrollBy, user-gesture iframe.focus) failed because Chrome's built-in PDF viewer runs as an internal plugin that doesn't reliably accept programmatic focus or expose its scroll viewport to JavaScript. Meanwhile, our `preventDefault()` wasn't stopping the *wiki page* from scrolling because `overflow` wasn't locked on `<body>`.

**Simple fix (two parts):**

1. **`body.fv-noscroll { overflow: hidden !important }`** — Added to `<body>` when the FileViewer opens, removed when it closes. This physically prevents the wiki page from scrolling regardless of what keyboard events do. The `!important` overrides any template styles.

2. **Click-to-scroll for PDFs** — Removed all iframe focus hackery. When viewing a PDF, a floating prompt says "Click the PDF to scroll it". Clicking the PDF gives the browser's native PDF viewer focus through a real mouse gesture — which browsers always honor. Once the PDF has native focus, arrow keys, Page Up/Down, and Space work within it. The prompt fades out when the mouse hovers over the PDF.

The key handler still intercepts `q`/`Escape` (close) and `h`/`l` (prev/next), swallowing all other keys to prevent any residual scrolling.

## v2.4.3 (2026-03-05)

### Fix: PDF scrolling — switched to user-gesture iframe focus approach

**Why contentWindow.scrollBy() didn't work:** The browser's built-in PDF viewer (Chrome, Firefox, Edge) renders in its own internal plugin context with a private scroll viewport. The iframe's `contentWindow` scroll APIs operate on the iframe's document, not the PDF plugin's viewport. There is no DOM API to scroll a browser-native PDF viewer programmatically.

**New approach:** The only way to scroll a PDF is to give the iframe real keyboard focus. `iframe.focus()` works reliably when called from within a user gesture handler (keydown, click).

**Flow:**
1. PDF opens with a floating prompt: "Press any key or click PDF to scroll"
2. User presses any key (j, k, arrows, space, etc.) → our handler calls `iframe.focus()` from the keydown context (valid user gesture) → iframe gets real focus → prompt hides
3. Once the iframe has focus, all keyboard events fire INSIDE the iframe. Our parent document handler never sees them. The PDF viewer handles scrolling natively.
4. User clicks nav arrows, close button, or outside the iframe → focus returns to parent document → our handler catches q/h/l normally → prompt reappears
5. Clicking directly on the PDF also activates it (native mousedown focus)

**Why this works when the previous attempts didn't:**
- v2.4.1 called `iframe.focus()` on load/setTimeout — not a user gesture, so browsers may reject it
- v2.4.2 tried `contentWindow.scrollBy()` — doesn't reach the PDF plugin's viewport
- v2.4.3 calls `iframe.focus()` inside a `keydown` handler — this is a valid user gesture context, browsers allow it

## v2.4.2 (2026-03-05)

### Fix: PDF still scrolling the wiki page instead of the PDF content

**Root cause:** The v2.4.1 approach relied on `iframe.focus()` to let keyboard events reach the iframe naturally. This doesn't work because: (1) cross-document keyboard focus is unreliable across browsers, (2) even when the iframe technically has focus, the parent document's `keydown` listener fires first and `stopImmediatePropagation()` blocks it, and (3) without `preventDefault()` on the parent event, the browser's default action (scrolling the wiki page) still happens.

**Fix:** Completely removed the iframe auto-focus approach. Now the PDF handler:
1. Calls `preventDefault()` on ALL keys (stops wiki page from scrolling)
2. Calls `stopImmediatePropagation()` (stops Ranger from processing)
3. Programmatically scrolls the iframe via `contentWindow.scrollBy()` / `scrollTo()`

**PDF keyboard controls:**
- `j` / `↓` — scroll down 60px
- `k` / `↑` — scroll up 60px
- `PageDown` / `Space` — scroll down 500px
- `PageUp` — scroll up 500px
- `g` / `Home` — scroll to top
- `G` / `End` — scroll to bottom
- `h` / `l` — prev/next file
- `q` / `Escape` — close viewer

Stores a `_pdfIframe` reference that's cleaned up on navigation and close.

## v2.4.1 (2026-03-05)

### Improvement: PDF keyboard scrolling and image pan with Shift+Arrows

**PDF viewer:**
- The iframe now auto-focuses on load (and via a 100ms fallback for cached loads), so arrow keys, Page Up/Down, and Space immediately scroll the PDF without needing to click it first
- The key handler detects `_viewType === 'pdf'` and only intercepts `q`/`Escape` (close) and `h`/`l` (prev/next file). All other keys pass through to the iframe naturally — arrow keys scroll, Page Up/Down page, Space advances, etc.

**Image pan with keyboard:**
- When zoomed into an image (zoom > 100%), `Shift+Arrow` keys pan the view by 80px per press
- Also works with `Shift+H/J/K/L` (vim-style): H=left, J=down, K=up, L=right
- Panning is smooth and updates the zoom info in the status bar

**Hint bar updates:**
- Images now show: `e:edit  +/-:zoom  0:reset  Shift+←↑→↓:pan  h/l:←→  q:close`
- PDFs now show: `↑↓/PgUp/PgDn:scroll  h/l:←→  q:close`

**Technical:**
- Added `_viewType` property to FileViewer, set per content type in `renderViewContent()`
- Restructured `handleKey()`: PDF branch returns early (allowing key passthrough), everything else blocks propagation as before

## v2.4.0 (2026-03-05)

### New: Imagebox plugin support in insert dialog

Added a **Box** toggle row to the insert dialog (between Link and Caption). When set to "On", the generated syntax is wrapped in `[..]` brackets to produce a Wikipedia-style figure box with the caption displayed underneath.

Example output with box enabled:
- `[{{ :photos:cat.jpg?400|My cat }}]` → renders as a centered figure box with caption

**Insert dialog sections are now:**
1. Align (None / Left / Center / Right)
2. Size (Original / 200 / 400 / 600 / Custom)
3. Link (Detail / Direct / No link / Link only)
4. Box (Off / On) ← new
5. Caption (free text)
6. Insert button

All keyboard navigation updated: Tab cycles all 6 sections, `←`/`→` and `1`-`2` work on the Box row, `j`/`k` navigate between rows. The live syntax preview at the bottom shows the `[..]` wrapping in real-time.

## v2.3.7 (2026-03-05)

### Improvement: Uploaded file auto-selected and ready to insert

After a successful upload, the cursor now moves to the newly uploaded file and the status bar shows "N uploaded — press i to insert". The upload callback captures the first successfully uploaded file's ID, stores it as `_pendingSelect`, and when `loadCurrent()` refreshes the directory listing, it scans for that ID and positions the cursor on it. Just press `i` to open the insert dialog immediately.

## v2.3.6 (2026-03-05)

### Fix: Delete confirm, rename, mkdir prompts all broken by stale event listener

**Root cause:** `mount()` attached a permanent `addEventListener('keydown')` on `cmdInput` that always called `execCmd()` on Enter. This was registered once at startup and never removed. When `showPrompt()` (used by delete confirm, rename, mkdir) set its own `onkeydown` property handler, BOTH fired on Enter:

1. The permanent `addEventListener` fired first → `execCmd()` processed 'y' as an unknown command → showed "Unknown: y"
2. The property-based `onkeydown` from `showPrompt` either didn't fire or fired after `exitCmd()` had already cleared it

This meant every prompt-based operation (delete confirm, rename, mkdir) was broken — Enter always triggered `execCmd()` instead of the prompt's callback.

**Fix:** Removed the permanent `addEventListener`. Each command line mode (`enterCmd`, `enterSearch`, `showPrompt`) already sets its own `cmdInput.onkeydown` handler, and `exitCmd()` clears it. No global listener needed.

## v2.3.5 (2026-03-05)

### Fix: Files not actually deleted (inverted return value)

**Root cause:** `media_delete()` returns `0` on success and non-zero error codes on failure. The old code had `if (media_delete(...))` — which treats `0` (success) as falsy, so it *always* reported deletion as failed even when the file was successfully removed.

**PHP fixes:**
- Correct check: `$res === 0` for success
- Added direct `unlink()` fallback if `media_delete()` fails or doesn't exist
- Final verification via `!file_exists($file)` — if the file is gone by any means, report success
- Cleans up empty parent directories after delete
- Removes stale `.changes` meta files for deleted media

**JS fixes:**
- Clears fuzzy filter (`fuzzyQuery`, `fuzzyActive`) before reloading after delete, so the refreshed list shows all files rather than being filtered through a stale query
- Shows per-file error details on partial failures

## v2.3.4 (2026-03-05)

### Fix: Typing 'y' in delete confirm triggers fuzzy filter instead

The fuzzy filter's `oninput` handler on `cmdInput` was persisting across different command line modes. When `enterSearch()` set `cmdInput.oninput` for live filtering, that handler remained attached when `showConfirm()` → `showPrompt()` reused the same input element. So typing 'y' in the delete confirm prompt fired the fuzzy filter, filtering the list to items containing 'y' instead of registering as the confirmation.

**Fix:** `showPrompt()`, `enterCmd()`, and `exitCmd()` now all explicitly clear `cmdInput.oninput = null` and `cmdInput.onkeydown = null` before setting their own handlers. This ensures no stale handlers from a previous command line mode leak into the current one.

## v2.3.3 (2026-03-05)

### Fix: Uploaded files corrupted (images broken)

Replaced `move_uploaded_file()` with DokuWiki's native `io_saveFile()`. The old approach could silently corrupt binary files on some server configurations (cross-partition moves, open_basedir restrictions, certain PHP handlers).

**New upload flow:**
1. Read the uploaded temp file into memory via `file_get_contents()`
2. Verify the read size matches `filesize()` of the temp file
3. Write via `io_saveFile()` which does atomic writes with file locking (writes to temp, then renames — prevents partial writes)
4. `clearstatcache()` + verify the written file size matches the source
5. If size mismatch, delete the corrupted file and return a specific error message
6. `chmod` only runs if `$conf['fperm']` is actually set (was previously calling `chmod($target, null)` if unset)

Falls back to `file_put_contents()` with length verification if `io_saveFile()` doesn't exist.

## v2.3.2 (2026-03-05)

### Fix: Missing namespace prefix in inserted syntax

The insert dialog and yank (`yy`) were generating `{{namespace:file.jpg}}` instead of `{{:namespace:file.jpg}}`. Without the leading colon, DokuWiki interprets the path as relative to the current page's namespace, so it resolves to the wrong file. Now both `buildSyntax()` and `yankCurrent()` prepend `:` if the ID doesn't already start with one.

## v2.3.1 (2026-03-05)

### Fix: Broken image preview in insert dialog

The preview used `thumbUrl` (DokuWiki's `fetch.php` resize endpoint), which fails if GD/ImageMagick can't process the image (common with AVIF, HEIC, or when thumbnail generation is disabled). Now uses the full `url` first (direct media link, always works), falls back to `thumbUrl`, and adds an `onerror` handler that hides the `<img>` entirely if both fail. CSS constrains the full-size image to the 48px thumbnail box.

## v2.3.0 (2026-03-05)

### New: Insert Dialog with DokuWiki Syntax Builder

Pressing `i` on a file (or `l`/`Enter` in popup mode) opens a keyboard-driven insert dialog:

**Options:**
- **Alignment:** None, Left, Center, Right — controls `{{id}}` vs `{{id }}` vs `{{ id }}` vs `{{ id}}` spacing
- **Size:** Original, 200, 400, 600, Custom (W×H) — generates `?200` or `?200x150` params
- **Linking:** Detail (default), Direct, No link, Link only — generates `?direct`, `?nolink`, `?linkonly`
- **Caption:** Free text input — generates `|caption text`
- **Live syntax preview** in green showing the exact wiki markup that will be inserted

**Keyboard navigation:**
- `Tab` / `Shift+Tab` — cycle between sections (Align → Size → Link → Caption → Insert)
- `j`/`k` or `↑`/`↓` — move between sections
- `h`/`l` or `←`/`→` — change option within a section
- `1`-`5` — quick-select option by number
- `Enter` — insert the syntax and close
- `Escape` — cancel

**Other changes:**
- `i` key remapped from "toggle preview" to "insert dialog"
- `I` (shift) now toggles the preview pane
- `:insert` command added to command mode
- In full-page mode (no editor), `i` falls back to `yy` (yank syntax to clipboard)
- `insertCallback` now accepts a syntax string instead of a file object
- `l`/`Enter` on files in popup mode now opens the insert dialog instead of raw-inserting

## v2.2.7 (2026-03-05)

### Fix: Keyboard permanently dying in full-page media manager

**Root cause:** Pressing `q` or `Escape` (when no filter active) called `close()`, which set `this.destroyed = true` and removed the document keydown listener. In popup mode this is correct (it removes the overlay). In full-page mode there's nothing to close — it just killed the manager permanently with no recovery.

**Fix:** `close()` now checks `this.isPopup`. In full-page mode it simply blurs the container (so DokuWiki's own shortcuts work) instead of destroying the instance.

**Additional focus improvements:**
- `mouseenter` on the container auto-grabs focus — just hovering over the manager reactivates keyboard input without needing to click
- `mousedown` handler with `setTimeout` for reliable focus capture
- Full-page mode gets a visible **focus overlay**: when focus leaves the manager, a semi-transparent overlay appears with "Click or hover to activate keyboard". Clicking or hovering dismisses it and restores focus.
- `focusin`/`focusout` event pair tracks focus state with a 50ms debounce to avoid flicker when focus moves between the container and cmdInput
- Parent `#mediaplus-fullpage` wrapper also has a click handler for focus recovery

## v2.2.6 (2026-03-05)

### Fix: Upload failing with `ArgumentCountError: Too few arguments to function media_save()`

Removed `media_save()` entirely. Its function signature varies too much across DokuWiki versions (some expect 4 args, some 5, some expect a `$_FILES`-style array, some expect a custom array) to be reliably called from a plugin. The upload now uses `move_uploaded_file()` directly with `io_makeFileDir()` for path creation and `@chmod()` for proper permissions. Also hooks into `addMediaLogEntry()` and `idx_addPage()` (guarded by `function_exists`) to keep DokuWiki's changelog and search index up to date.

## v2.2.5 (2026-03-05)

### Fix: "File type not allowed" on valid files (jpg, png, etc.)

`media_contentcheck()` returns `0` for **OK** and negative values for failures. The v2.2.4 code treated `=== 0` as failure, blocking every single file regardless of type. Removed the standalone `media_contentcheck()` call entirely — `media_save()` already runs this check internally, so calling it separately was redundant and in this case actively harmful.

## v2.2.4 (2026-03-05)

### Fix: Upload failing with generic "Upload error"

**PHP backend rewrite (`ajaxUpload`):**
- `media_save()` signature varies across DokuWiki versions — the old code passed an array format that some versions don't accept. New code tries `media_save()` first, then falls back to manual `move_uploaded_file()` + `io_makeFileDir()` if it fails.
- Added `is_uploaded_file()` validation before processing.
- File name sanitization now uses `cleanID($ns . ':' . $name, false, true)` with `noNS()` to properly preserve extensions across DokuWiki versions. Falls back to manual `cleanID(basename) . '.' . ext` if the first approach returns empty.
- Added overwrite check: if file exists and `overwrite` is false, returns the "File already exists" error instead of silently failing.
- Added permission check for overwrite: requires `AUTH_DELETE` on existing files.
- PHP upload error codes (`UPLOAD_ERR_INI_SIZE`, `UPLOAD_ERR_PARTIAL`, etc.) are now translated to human-readable messages instead of the generic "Upload error".
- `@` error suppression on `media_save()` prevents PHP warnings from corrupting the JSON response.
- Calls `media_notify()` after successful save for DokuWiki's indexing.

**JS error handling:**
- XHR error handler now distinguishes network errors (status 0), JSON parse failures (strips HTML tags from PHP error pages and shows first 200 chars), and server-returned errors.
- Per-file upload results now show individual error messages in the status bar: `"2 uploaded, 1 failed: photo.raw: File type not allowed"`.
- Failed uploads are logged to `console.warn` with full detail.

## v2.2.3 (2026-03-05)

### Fix: PageUp/PageDown scrolling browser instead of file list

Added `e.preventDefault()` handling for `PageUp`, `PageDown`, `Home`, and `End` keys in the Ranger keyboard handler. These now move the cursor by ~25% of the list (PageUp/Down) or jump to the first/last item (Home/End). The FileViewer already blocks all keys via `stopImmediatePropagation`, so these are also suppressed when the viewer is open.

## v2.2.2 (2026-03-05)

### Fix: AVIF (and other modern image formats) not recognized as images

AVIF files were falling through to the generic file card because `.avif` wasn't in the PHP image extension list. Added `.avif`, `.heic`, `.heif`, `.tiff`, `.tif`, and `.ico` to the `$isImage` check in `buildFileInfo()`. Since `isImage` is set server-side and passed to the JS as a flag, no JS changes were needed — the viewer, preview pane, thumbnail generation, and edit button all work automatically.

Also added `@` error suppression on `getimagesize()` and excluded `.heic`/`.heif` from dimension detection since PHP's GD library doesn't support those formats natively.

## v2.2.1 (2026-03-05)

### Fix: Keyboard focus lost after clicking outside

**Root cause:** Ranger's `handleKey` guard rejected all keys when `document.activeElement` was anything other than the container, cmdInput, or `document.body`. Clicking anywhere on the DokuWiki page moved focus to another element, permanently disabling keyboard input with no way to recover.

**Fixes:**
- Relaxed the guard clause: now only bails if focus is on an `INPUT`/`TEXTAREA`/`SELECT` that is *outside* the Ranger container (checked via `container.contains()`). This means clicking on the page body, a `<div>`, a `<span>`, or any non-input element no longer blocks key handling.
- Added click-to-refocus handler on the `.rng` container — clicking anywhere inside it calls `container.focus()` (unless the command input is active)
- Added click-to-refocus on the popup overlay background, so clicking the dimmed area around the manager also restores focus

**Visual indicator when focus is lost:**
- The purple status bar dims to gray (`#565f89`) when focus leaves the manager (via `:not(:focus-within)` CSS)
- The help bar appends `│ click here to regain focus` in amber when unfocused
- Both indicators disappear instantly when focus is restored

## v2.2.0 (2026-03-05)

### Bug Fix: Delete confirm Enter key leaking to Ranger

Fixed the `dd` → `y` → Enter flow opening a file. The root cause: all prompt/search/command input handlers (`showPrompt`, `enterSearch`, `enterCmd`, and the mount() `cmdInput` listener) now call `e.stopImmediatePropagation()` on Enter and Escape. This prevents the keydown event from propagating to Ranger's document-level handler after the command line has been closed and focus returned.

### New: Live Fuzzy Filter

**`/` now opens a live fuzzy filter** that narrows the file list as you type:
- Characters don't need to be adjacent — typing `tjs` matches `test.js`, `thumbnail.json`, etc.
- Results are ranked by match quality (consecutive matches, start-of-name matches score higher)
- Matched characters are highlighted in **amber** in the filename column
- Counter shows `[N matches]` and position updates to `cursor/filtered/total`

**Fuzzy filter interactions:**
- While the filter input is focused: type to filter, `Ctrl+j`/`Ctrl+k` or arrows to navigate results, Enter to accept (filter stays active, input closes), Escape to clear filter
- After accepting with Enter: the filtered list stays active, `n`/`N` cycle through results, `Backspace` removes the last filter character, `Escape` clears the filter and restores the full listing
- Navigating to a different directory (`h`/`l`) automatically clears the filter

## v2.1.2 (2026-03-05)

### Fixes: Viewer Navigation & Input Isolation

**Keyboard isolation:** When the file viewer is open, ALL keyboard input now goes exclusively to the viewer. The Ranger behind it is completely inert — no key presses leak through. This is achieved via two mechanisms:
- `viewerOpen` flag on Ranger causes its `handleKey` to bail out immediately
- FileViewer's `handleKey` calls `stopImmediatePropagation()` on every keydown event

**Clickable prev/next navigation zones:** Large hover-to-reveal side panels on the left and right edges of the content area. Hovering fades in an arrow (`‹` / `›`) over a dark gradient; clicking navigates to the previous/next file. These are always present when viewing multiple files, for any file type (not just images).

**Other:**
- FileViewer now accepts an `onClose` callback to notify the parent Ranger when the viewer closes
- `viewerOpen` flag is set on open and cleared on close for both `openViewer` and `openEditor` code paths
- Side nav zones use `z-index: 5` to sit above content but below any floating UI

## v2.1.1 (2026-03-05)

### New: Image Zoom & Pan

- **Scroll wheel zoom:** Zooms toward the mouse pointer position for precise control
- **Keyboard zoom:** `+`/`=` to zoom in, `-` to zoom out, `0` to reset to fit
- **Click-and-drag panning:** When zoomed past 100%, click and drag to pan around the image; cursor changes to grab/grabbing
- Zoom percentage displayed in the status bar (e.g. `150%`)
- Zoom state resets when navigating between files or entering edit mode
- Smooth CSS transitions on zoom transforms
- Updated hint bar: `e:edit  +/-:zoom  0:reset  scroll:zoom  h/l:←→  q:close`

## v2.1.0 (2026-03-05)

### New: Floating File Viewer

**Files now open in a floating modal instead of a new browser tab.** The viewer supports:

- **Images:** Full-size preview with smooth rendering, press `e` to enter edit mode
- **PDFs:** Embedded iframe viewer
- **Video:** Inline playback with controls (mp4, webm, ogg, mov)
- **Audio:** Playback widget with controls (mp3, wav, ogg, flac, aac)
- **Text/code:** Monospace rendered preview (txt, md, csv, json, xml, html, css, js, php, py, sh, conf, yml, etc.)
- **Other files:** File info card with icon, metadata, media ID, and download button

**Navigation within the viewer:**
- `h` / `←` — previous file
- `l` / `→` — next file
- `e` — enter edit mode (images only)
- `q` / `Escape` — close viewer (or exit edit mode first)

**Integrated image editor** (replaces the old standalone editor):
- Rotate CW/CCW, flip H/V
- Save as new file or overwrite original
- Edit mode toolbar replaces view toolbar; Escape returns to view mode

**Visual:**
- Same Tokyo Night dark theme with purple accent status bar
- Checkerboard transparency background in edit mode
- Backdrop click closes viewer

## v2.0.1 (2026-03-05)

### Visual
- Changed accent color from blue (#7aa2f7) to purple (#bb9af7) across all UI elements: path, status bar, directory names, active rows, labels, links, drag outline, command caret, editor title

## v2.0.0 (2026-03-05)

### Major Rewrite — Ranger-Style UI

**New three-pane layout inspired by the `ranger` file manager:**
- Pane 1 (left): Parent directory listing for context navigation
- Pane 2 (center): Current directory contents with full file metadata (permissions, size, date)
- Pane 3 (right): Live preview — shows directory contents, file info, image previews, usage data, or help

**Vim keybindings:**
- `j`/`k` — navigate up/down (also arrow keys)
- `h`/`l` — parent dir / enter dir (also arrow keys)
- `gg`/`G` — jump to first / last item
- `/` — incremental search, `n`/`N` — next/previous match
- `Space` — toggle selection + advance cursor
- `V` — visual (range) select mode
- `dd` — delete, `yy` — yank wiki syntax to clipboard, `pp` — paste-move selected files here
- `r` — rename, `a` — mkdir, `u` — upload
- `o`/`O` — cycle sort field / order, `f` — cycle type filter
- `i` — toggle preview pane
- `:` — command mode (`:cd`, `:mkdir`, `:rm`, `:mv`, `:sort`, `:filter`, `:usage`, `:edit`, `:help`, `:q`)
- `?` — help overlay, `q`/`Escape` — close

**Full-page media manager interception:**
- Plugin now hooks `TPL_ACT_RENDER` to replace `do=media` (the full-page media manager)
- Renders inline (non-popup) Ranger instance when visiting `doku.php?do=media`
- Popup mode still works for the editor toolbar button

**Visual design:**
- Tokyo Night color scheme — dark terminal aesthetic
- Monospace typography (JetBrains Mono / Fira Code fallback chain)
- Vim-style status line (blue bar: position, filename, selection count, sort, version)
- Quick-reference key hint bar at bottom
- Command/search line with `:` and `/` prefix indicators
- Ranger-style selection markers (`>`) and permission strings
- Responsive: hides panes progressively on smaller screens

**Preserved from v1.x:**
- All AJAX backend endpoints (list, tree, upload, delete, rename, move, search, usage, fileinfo, save_edit, newfolder)
- Image editor (rotate, flip, save-as-new / overwrite)
- Drag-and-drop upload with progress
- ACL permission checks and security token validation
- Localization support, admin configuration

## v1.0.3 (2026-03-04)

### Bug Fixes
- Fixed media manager not intercepting: removed early bail-out that prevented all hooks from installing when MEDIAPLUS_CONF wasn't yet defined
- Restructured script to read config lazily — `window.open` patch is now installed immediately when the IIFE executes, DOM-dependent hooks (tb_mediapopup, click listeners, jQuery) wait for DOMContentLoaded
- Added retry logic for `tb_mediapopup` patching (0ms, 200ms, 1s, 3s) in case toolbar.js runs after our script
- All hooks now fall back to default media manager behavior if config isn't loaded (e.g. logged-out users)
- Made PHP user-detection more robust: checks both `$INFO['userinfo']` and `$_SERVER['REMOTE_USER']`
- Added `console.log` diagnostics to help debug hook installation

## v1.0.2 (2026-03-04)

### Bug Fixes
- Fixed media manager not being intercepted: rewrote hookMediaManager with four interception layers:
  1. Override `tb_mediapopup()` — the actual toolbar handler DokuWiki uses
  2. Monkey-patch `window.open()` to catch any code path opening `mediamanager.php`
  3. Capture-phase click listener on links/buttons referencing the media manager
  4. jQuery delegation on `#tool__bar .toolbutton` for jQuery-bound setups
- Previous approach incorrectly targeted `dw_mediamanager.open` (only exists inside the media manager page itself, not on the editor page)

## v1.0.1 (2026-03-04)

### Bug Fixes
- Fixed fatal error: replaced call to undefined `php_upload_max_size()` with a proper helper method that reads PHP's `upload_max_filesize` and `post_max_size` ini values

## v1.0.0 (2026-03-04)

### Initial Release

**Core Features**
- Grid/list view toggle with lazy-loaded thumbnails
- Drag-and-drop file upload with real-time progress bar
- Multi-file upload support
- Inline image preview lightbox with keyboard navigation
- Batch operations: multi-select, delete, move

**Additional Features**
- Image editor: crop, resize, rotate (CW/CCW), flip (H/V), save-as-new or overwrite
- Advanced search with live filtering by file name
- Filter by file type: images, documents, audio/video, archives
- Sortable columns: name, date, size (ascending/descending)
- Collapsible folder tree navigation sidebar
- File usage tracking — scan wiki pages for media references
- Breadcrumb namespace navigation

**UI/UX**
- Full popup replacement — hooks into DokuWiki's media manager button
- Inherits DokuWiki theme colours via CSS custom properties
- Automatic dark mode support via `prefers-color-scheme`
- Responsive layout with mobile-friendly adaptations
- Detail panel for file metadata and previews
- Status bar with file/folder counts and version display

**Architecture**
- Localization-ready with complete English language file (lang/en/lang.php)
- All UI strings externalised for translation
- Configurable via DokuWiki admin settings (default view, grid columns, thumbnail size, feature toggles)
- HTML escaping throughout JavaScript to prevent XSS
- ACL permission checks on all server-side operations
- Security token validation on all write operations
- AJAX backend with JSON responses
