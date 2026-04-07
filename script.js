/**
 * MediaPlus - Ranger-style Media Manager for DokuWiki
 * @version 2.22.1
 * @license GPL 2
 *
 * Three-pane file manager inspired by ranger, with vim keybindings.
 * Pane 1: Directory tree (parent context)
 * Pane 2: Current directory contents
 * Pane 3: File preview / info
 */
(function () {
    'use strict';

    // Config is injected as an inline script in <head> — may not be available
    // at JS parse time when loaded via lib/exe/js.php, but will be ready by DOMContentLoaded.
    function getLang(key) {
        var L = window.MEDIAPLUS_LANG || {};
        var s = L[key] || key;
        var args = Array.prototype.slice.call(arguments, 1);
        var i = 0;
        return s.replace(/%[ds]/g, function () { return args[i++] !== undefined ? args[i - 1] : ''; });
    }
    function lang() { return getLang.apply(null, arguments); }
    function getConf(key) { return (window.MEDIAPLUS_CONF || {})[key]; }
    function isReady() { return !!(window.MEDIAPLUS_LANG && window.MEDIAPLUS_CONF); }

    /** Apply the saved theme to a DOM element */
    function applyThemeToElement(elem) {
        try {
            var theme = localStorage.getItem('mediaplus_theme');
            if (!theme) theme = getConf('defaultTheme') || 'tokyo';
            elem.setAttribute('data-theme', theme);
        } catch (e) {
            var fallback = getConf('defaultTheme') || 'tokyo';
            elem.setAttribute('data-theme', fallback);
        }
    }

    function esc(str) {
        if (str == null) return '';
        var d = document.createElement('div');
        d.appendChild(document.createTextNode(String(str)));
        return d.innerHTML;
    }
    function escAttr(str) { return esc(str).replace(/`/g, '&#96;'); }

    function formatSize(bytes) {
        if (bytes === 0) return '0B';
        var u = ['B', 'K', 'M', 'G'];
        var i = Math.floor(Math.log(bytes) / Math.log(1024));
        return (bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0) + u[i];
    }
    function formatDate(ts) {
        if (!ts) return '';
        var d = new Date(ts * 1000);
        if (isNaN(d.getTime())) return '';
        var p = function (n) { return n < 10 ? '0' + n : n; };
        return d.getFullYear() + '-' + p(d.getMonth()+1) + '-' + p(d.getDate()) +
               ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }
    function padLeft(str, len) { while (str.length < len) str = ' ' + str; return str; }

    function el(tag, attrs, children) {
        var node = document.createElement(tag);
        if (attrs) Object.keys(attrs).forEach(function (k) {
            if (k === 'className') node.className = attrs[k];
            else if (k === 'innerHTML') node.innerHTML = attrs[k];
            else if (k.indexOf('on') === 0) node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
            else node.setAttribute(k, attrs[k]);
        });
        if (children) (Array.isArray(children) ? children : [children]).forEach(function (c) {
            if (typeof c === 'string') node.appendChild(document.createTextNode(c));
            else if (c) node.appendChild(c);
        });
        return node;
    }

    function getFileIcon(item) {
        if (item.type === 'dir') return '\uD83D\uDCC1\uFE0F';
        if (item.isImage) return '\uD83D\uDDBC\uFE0F';
        var ext = (item.ext || '').toLowerCase();
        if (ext === 'pdf') return '\uD83D\uDCC4\uFE0F';
        if (['doc','docx','odt','rtf','txt'].indexOf(ext) >= 0) return '\uD83D\uDCC3\uFE0F';
        if (['mp4','webm','avi','mov','mkv'].indexOf(ext) >= 0) return '\uD83C\uDFAC\uFE0F';
        if (['mp3','ogg','wav','flac','aac'].indexOf(ext) >= 0) return '\uD83C\uDFB5\uFE0F';
        if (['zip','tar','gz','rar','7z'].indexOf(ext) >= 0) return '\uD83D\uDCE6\uFE0F';
        if (['xls','xlsx','ods','csv'].indexOf(ext) >= 0) return '\uD83D\uDCCA\uFE0F';
        if (['ppt','pptx','odp'].indexOf(ext) >= 0) return '\uD83D\uDCCA\uFE0F';
        if (['html','htm','xml','json','css','js','php','py','sh'].indexOf(ext) >= 0) return '\uD83D\uDCBB\uFE0F';
        return '\uD83D\uDCC4\uFE0F';
    }
    function getPerms(item) {
        if (item.type === 'dir') return 'drwxr-x';
        return item.writable ? '-rw-r--' : '-r--r--';
    }

    // ── AJAX ──
    var Ajax = {
        call: function (action, params, onSuccess, onError) {
            var fd = new FormData();
            fd.append('call', 'plugin_mediaplus_' + action);
            fd.append('sectok', getConf('sectok'));
            if (params) Object.keys(params).forEach(function (k) {
                var v = params[k];
                if (Array.isArray(v)) {
                    // Check if it's an array of objects (needs JSON)
                    if (v.length > 0 && typeof v[0] === 'object') {
                        fd.append(k, JSON.stringify(v));
                    } else {
                        v.forEach(function (x) { fd.append(k + '[]', x); });
                    }
                }
                else fd.append(k, v);
            });
            var xhr = new XMLHttpRequest();
            xhr.open('POST', DOKU_BASE + 'lib/exe/ajax.php', true);
            xhr.onreadystatechange = function () {
                if (xhr.readyState !== 4) return;
                try {
                    var data = JSON.parse(xhr.responseText);
                    data.success ? (onSuccess && onSuccess(data)) : (onError && onError(data.error || 'Error'));
                } catch (e) { onError && onError('Server error'); }
            };
            xhr.send(fd);
        },
        /**
         * Upload files one at a time sequentially.
         * onProg(loaded, total, fileIdx, fileCount, fileName) — per-file + overall progress
         * onDone(results) — array of per-file results
         * onErr(msg) — fatal error (network etc)
         */
        upload: function (ns, files, ow, onProg, onDone, onErr) {
            var results = [];
            var fileIdx = 0;
            var totalBytes = 0;
            var completedBytes = 0;
            for (var i = 0; i < files.length; i++) totalBytes += files[i].size;

            function uploadNext() {
                if (fileIdx >= files.length) {
                    if (onDone) onDone(results);
                    return;
                }
                var file = files[fileIdx];
                var fd = new FormData();
                fd.append('call', 'plugin_mediaplus_upload');
                fd.append('sectok', getConf('sectok'));
                fd.append('ns', ns);
                fd.append('overwrite', ow ? '1' : '0');
                fd.append('upload[]', file, file.name);

                var xhr = new XMLHttpRequest();
                xhr.open('POST', DOKU_BASE + 'lib/exe/ajax.php', true);
                if (onProg) xhr.upload.addEventListener('progress', function (e) {
                    if (e.lengthComputable) {
                        onProg(completedBytes + e.loaded, totalBytes, fileIdx, files.length, file.name);
                    }
                });
                xhr.onreadystatechange = function () {
                    if (xhr.readyState !== 4) return;
                    completedBytes += file.size;

                    if (xhr.status === 0) {
                        results.push({ name: file.name, success: false, error: 'Network error' });
                    } else {
                        try {
                            var data = JSON.parse(xhr.responseText);
                            if (data.success && data.results) {
                                data.results.forEach(function (r) { results.push(r); });
                            } else {
                                results.push({ name: file.name, success: false, error: data.error || 'Unknown error' });
                            }
                        } catch (e) {
                            var msg = 'Server error (HTTP ' + xhr.status + ')';
                            var raw = xhr.responseText || '';
                            var stripped = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
                            if (stripped.length > 0 && stripped.length < 300) msg += ': ' + stripped;
                            else if (stripped.length >= 300) msg += ': ' + stripped.substring(0, 200) + '...';
                            results.push({ name: file.name, success: false, error: msg });
                        }
                    }

                    // Report overall progress for completed file
                    if (onProg) onProg(completedBytes, totalBytes, fileIdx + 1, files.length, file.name);

                    fileIdx++;
                    uploadNext();
                };
                xhr.send(fd);
            }

            uploadNext();
        }
    };

    // ════════════════════════════════════════════════════════════════
    //  RANGER
    // ════════════════════════════════════════════════════════════════
    function Ranger(opts) {
        this.opts = opts || {};
        this.isPopup = !!opts.isPopup;
        this.insertCallback = opts.insertCallback || null;
        this.currentNs = opts.startNs || '';
        this.items = []; this.parentItems = [];
        this.cursor = 0; this.selected = {};
        this.visualMode = false; this.visualAnchor = 0;
        this.sortField = 'name'; this.sortOrder = 'asc'; this.filterType = '';
        this.searchQuery = ''; this.searchMatches = []; this.searchMatchIdx = -1;
        this.keyBuffer = ''; this.keyTimer = null;
        this.showPreview = true;
        this.container = null; this.destroyed = false; this.viewerOpen = false;
        this.message = ''; this.messageTimer = null;
        this.msgLog = [];
        this.revMode = false; this.revData = null; this.revMeta = null; this.revCursor = 0; this.revKeyBuffer = ''; this.revKeyTimer = null;
        this.usageMode = false; this.usageData = null; this.usageCursor = 0;
        this.scrapeMode = false; this.scrapeData = null; this.scrapeCursor = 0; this.scrapeSelected = {};
        this.zipMode = false; this.zipMediaId = null; this.zipName = ''; this.zipMtime = 0; this.zipPath = ''; this.zipHistory = [];
        this.moveClipboard = []; // IDs cut for moving
        this.keepOpen = false;
        this.helpOpen = false;
        this.logOpen = false;
        this.settingsOpen = false;
        // Fuzzy filter
        this.allItems = [];
        this.fuzzyQuery = '';
        this.fuzzyActive = false;
        // Theme management
        this.themes = ['tokyo', 'matrix', 'purple', 'atari911'];
        this.themeNames = { tokyo: 'Tokyo Night', matrix: 'Matrix', purple: 'Purple', atari911: 'atari911.net' };
        var defaultTheme = getConf('defaultTheme') || 'tokyo';
        this.themeIdx = Math.max(0, this.themes.indexOf(defaultTheme));
        try {
            var saved = window.localStorage && localStorage.getItem('mediaplus_theme');
            if (saved && this.themes.indexOf(saved) >= 0) {
                this.themeIdx = this.themes.indexOf(saved);
            }
        } catch (e) {}
    }

    Ranger.prototype.mount = function (target) {
        var self = this;
        this.target = target;
        this.container = el('div', { className: 'rng', tabIndex: '0' });

        // Header
        var header = el('div', { className: 'rng-header' });
        this.pathEl = el('span', { className: 'rng-path' });
        header.appendChild(this.pathEl);
        var hr = el('div', { className: 'rng-header-right' });
        this.fileInput = el('input', { type: 'file', multiple: 'multiple', style: 'display:none',
            onChange: function () { self.uploadFiles(self.fileInput.files); } });
        hr.appendChild(this.fileInput);
        this.sortEl = el('span', { className: 'rng-sort' });
        hr.appendChild(this.sortEl);
        this.filterEl = el('span', { className: 'rng-filter' });
        hr.appendChild(this.filterEl);
        this.themeEl = el('span', { className: 'rng-theme-indicator',
            onClick: function () { self.cycleTheme(); },
            title: 'Cycle theme (T)'
        });
        hr.appendChild(this.themeEl);
        if (this.isPopup) hr.appendChild(el('span', { className: 'rng-close-btn', onClick: function () { self.close(); } }, '[x]'));
        header.appendChild(hr);
        this.container.appendChild(header);

        // Panes
        var panes = el('div', { className: 'rng-panes' });
        this.pane1 = el('div', { className: 'rng-pane rng-pane-parent' });
        this.pane1List = el('div', { className: 'rng-list' });
        this.pane1.appendChild(this.pane1List);
        panes.appendChild(this.pane1);

        this.pane2 = el('div', { className: 'rng-pane rng-pane-main' });
        this.pane2List = el('div', { className: 'rng-list' });
        this.pane2.appendChild(this.pane2List);
        panes.appendChild(this.pane2);

        this.pane3 = el('div', { className: 'rng-pane rng-pane-preview' });
        this.previewContent = el('div', { className: 'rng-preview-content' });
        this.pane3.appendChild(this.previewContent);
        panes.appendChild(this.pane3);
        this.container.appendChild(panes);

        // Command line
        this.cmdLine = el('div', { className: 'rng-cmdline', style: 'display:none' });
        this.cmdPrefix = el('span', { className: 'rng-cmd-prefix' });
        this.cmdInput = el('input', { type: 'text', className: 'rng-cmd-input', spellcheck: 'false' });
        this.cmdLine.appendChild(this.cmdPrefix);
        this.cmdLine.appendChild(this.cmdInput);
        this.container.appendChild(this.cmdLine);

        // Status
        var statusLine = el('div', { className: 'rng-status' });
        this.statusLeft = el('span', { className: 'rng-status-left' });
        this.statusCenter = el('span', { className: 'rng-status-center' });
        this.statusRight = el('span', { className: 'rng-status-right' });
        statusLine.appendChild(this.statusLeft);
        statusLine.appendChild(this.statusCenter);
        statusLine.appendChild(this.statusRight);
        this.container.appendChild(statusLine);

        // Progress bar (hidden by default)
        this.progressWrap = el('div', { className: 'rng-progress-wrap' });
        this.progressBar = el('div', { className: 'rng-progress-bar' });
        this.progressText = el('span', { className: 'rng-progress-text' });
        this.progressWrap.appendChild(this.progressBar);
        this.progressWrap.appendChild(this.progressText);
        this.progressWrap.style.display = 'none';
        this.container.appendChild(this.progressWrap);
        this._uploading = false;

        // Help bar — clickable command buttons
        this.helpBar = el('div', { className: 'rng-helpline' });
        var cmds = [
            ['j/k', 'nav', function () { /* no-op, just label */ }],
            ['h/l', 'dir', function () { /* no-op, just label */ }],
            ['/', 'filter', function () { self.enterSearch(); }],
            ['i', 'insert', function () { self.openInsertDialog(); }],
            ['u', 'upload', function () { self.fileInput.click(); }],
            ['a', 'mkdir', function () { self.mkdirPrompt(); }],
            ['dd', 'del', function () { self.deleteCurrent(); }],
            ['r', 'rename', function () { self.renamePrompt(); }],
            ['yy', 'cut', function () { self.yankCurrent(); }],
            ['pp', 'paste', function () { self.pasteMove(); }],
            ['Sp', 'sel', function () { self.toggleSel(); }],
            ['T', 'theme', function () { self.cycleTheme(); }],
            ['?', 'help', function () { self.showHelp(); }],
            ['q', 'quit', function () { if (self.isPopup) self.close(); }]
        ];
        cmds.forEach(function (c) {
            var btn = el('span', { className: 'rng-helpline-cmd' });
            btn.innerHTML = '<span class="rng-helpline-key">' + esc(c[0]) + '</span>' + esc(c[1]);
            btn.addEventListener('click', function (e) {
                e.preventDefault(); e.stopPropagation();
                c[2]();
                self.container.focus();
            });
            self.helpBar.appendChild(btn);
        });
        this.container.appendChild(this.helpBar);

        target.appendChild(this.container);

        this._onKey = function (e) { self.handleKey(e); };
        document.addEventListener('keydown', this._onKey);
        // Note: cmdInput keydown handlers are set per-mode by enterCmd/enterSearch/showPrompt
        this.setupDragDrop();

        // ── Focus management ──
        // Mouse hover over the manager reclaims focus automatically
        this.container.addEventListener('mouseenter', function () {
            if (document.activeElement !== self.cmdInput) {
                self.container.focus();
            }
        });

        // Click anywhere on the manager recaptures focus
        this.container.addEventListener('mousedown', function () {
            if (document.activeElement !== self.cmdInput) {
                // Use setTimeout so the mousedown doesn't immediately blur
                setTimeout(function () { self.container.focus(); }, 0);
            }
        });

        // Focus lost indicator overlay (full-page mode)
        if (!this.isPopup) {
            this.focusOverlay = el('div', { className: 'rng-focus-overlay',
                onClick: function () { self.container.focus(); }
            });
            this.focusOverlay.innerHTML = '<div class="rng-focus-msg">Click or hover to activate keyboard</div>';
            this.container.appendChild(this.focusOverlay);

            // Show/hide overlay based on focus state
            this.container.addEventListener('focusin', function () {
                self.focusOverlay.classList.remove('rng-focus-visible');
            });
            this.container.addEventListener('focusout', function () {
                // Delay to let focus settle (e.g. switching between container and cmdInput)
                setTimeout(function () {
                    var ae = document.activeElement;
                    if (!self.container.contains(ae)) {
                        // Don't show overlay if focus went to the upload panel
                        var upPanel = document.querySelector('.rng-upload-panel');
                        if (upPanel && upPanel.contains(ae)) return;
                        self.focusOverlay.classList.add('rng-focus-visible');
                    }
                }, 50);
            });
        }

        // Also listen on the parent wrapper for full-page mode
        if (this.target && this.target !== this.container) {
            this.target.addEventListener('click', function () {
                if (document.activeElement !== self.cmdInput) {
                    self.container.focus();
                }
            });
        }

        this.applyTheme();
        this.container.focus();
        this.navigate(this.currentNs);

        // Check for pending uploads from a previous session
        checkPendingUploads(this);
    };

    // ── Theme ──
    Ranger.prototype.applyTheme = function () {
        var theme = this.themes[this.themeIdx];
        this.container.setAttribute('data-theme', theme);
        this.themeEl.textContent = '\u25D0 ' + this.themeNames[theme];

        // Propagate theme to any open FileViewer/InsertDialog dialogs
        var fvDialogs = document.querySelectorAll('.fv-dialog, .ins-dialog');
        for (var i = 0; i < fvDialogs.length; i++) {
            fvDialogs[i].setAttribute('data-theme', theme);
        }
        // Propagate to upload panel
        if (activeUploadPanel && activeUploadPanel.panel) {
            activeUploadPanel.panel.setAttribute('data-theme', theme);
        }
    };
    /** Save theme choice to localStorage — only called on explicit user action */
    Ranger.prototype._saveTheme = function () {
        try {
            if (window.localStorage) localStorage.setItem('mediaplus_theme', this.themes[this.themeIdx]);
        } catch (e) {}
    };
    Ranger.prototype.cycleTheme = function () {
        this.themeIdx = (this.themeIdx + 1) % this.themes.length;
        this.applyTheme();
        this._saveTheme();
        this.showMsg('Theme: ' + this.themeNames[this.themes[this.themeIdx]]);
    };

    // ── Navigation ──
    Ranger.prototype.navigate = function (ns) {
        this.currentNs = ns;
        this.cursor = 0; this.selected = {}; this.visualMode = false;
        if (this.revMode) { this.revMode = false; this.revData = null; this.revMeta = null; }
        if (this.usageMode) { this.usageMode = false; this.usageData = null; }
        if (this.scrapeMode) { this.scrapeMode = false; this.scrapeData = null; this.scrapeSelected = {}; }
        if (this.zipMode) { this.zipMode = false; this.zipMediaId = null; this.zipName = ''; this.zipMtime = 0; this.zipPath = ''; this.zipHistory = []; }
        this.helpOpen = false; this.logOpen = false; this.settingsOpen = false;
        this.loadCurrent(); this.loadParent(); this.updatePath();
    };
    Ranger.prototype.loadCurrent = function () {
        var self = this;
        this.pane2List.innerHTML = '<div class="rng-loading">loading\u2026</div>';
        Ajax.call('list', { ns: this.currentNs, sort: this.sortField, order: this.sortOrder, filter: this.filterType },
        function (data) {
            self.allItems = [];
            (data.dirs || []).forEach(function (d) { d.type = 'dir'; self.allItems.push(d); });
            (data.files || []).forEach(function (f) { f.type = 'file'; self.allItems.push(f); });
            self.fuzzyQuery = '';
            self.fuzzyActive = false;
            self.items = self.allItems.slice();

            // If a file was just uploaded/created, move cursor to it
            if (self._pendingSelect) {
                var targetId = self._pendingSelect;
                self._pendingSelect = null;
                for (var i = 0; i < self.items.length; i++) {
                    if (self.items[i].id === targetId) {
                        self.cursor = i;
                        break;
                    }
                }
            } else if (self._pendingSelectMulti) {
                var ids = self._pendingSelectMulti;
                self._pendingSelectMulti = null;
                self.selected = {};
                var firstIdx = -1;
                for (var i = 0; i < self.items.length; i++) {
                    if (ids.indexOf(self.items[i].id) >= 0) {
                        self.selected[self.items[i].id] = true;
                        if (firstIdx < 0) firstIdx = i;
                    }
                }
                if (firstIdx >= 0) self.cursor = firstIdx;
            } else {
                if (self.cursor >= self.items.length) self.cursor = Math.max(0, self.items.length - 1);
            }

            self.renderPane2(); self.updatePreview(); self.updateStatus();
        },
        function (err) { self.pane2List.innerHTML = '<div class="rng-error">' + esc(err) + '</div>'; });
    };
    Ranger.prototype.loadParent = function () {
        var parentNs = this.currentNs.indexOf(':') >= 0 ? this.currentNs.substring(0, this.currentNs.lastIndexOf(':')) : '';
        var self = this;
        this.pane1List.innerHTML = '';
        Ajax.call('list', { ns: parentNs, sort: 'name', order: 'asc', filter: '' }, function (data) {
            self.parentItems = [];
            (data.dirs || []).forEach(function (d) { d.type = 'dir'; self.parentItems.push(d); });
            self.renderPane1();
        }, function () {});
    };

    // ── Rendering ──
    Ranger.prototype.renderPane1 = function () {
        var self = this;
        this.pane1List.innerHTML = '';
        if (this.currentNs) {
            var up = el('div', { className: 'rng-row', onClick: function () { self.goParent(); } });
            up.innerHTML = '<span class="rng-icon">..</span><span class="rng-fname rng-dirname">..</span>';
            this.pane1List.appendChild(up);
        }
        this.parentItems.forEach(function (item) {
            var cur = item.id === self.currentNs;
            var row = el('div', { className: 'rng-row' + (cur ? ' rng-row-active' : ''),
                onClick: function () { self.navigate(item.id); } });
            row.innerHTML = '<span class="rng-icon">' + getFileIcon(item) + '</span>' +
                '<span class="rng-fname rng-dirname">' + esc(item.name) + '/</span>';
            self.pane1List.appendChild(row);
        });
    };
    Ranger.prototype.renderPane2 = function () {
        var self = this;
        this.pane2List.innerHTML = '';
        if (!this.items.length) {
            var emptyMsg = this.fuzzyQuery ? '(no matches for: ' + esc(this.fuzzyQuery) + ')' : '(empty)';
            this.pane2List.innerHTML = '<div class="rng-empty">' + emptyMsg + '</div>';
            return;
        }
        var fq = this.fuzzyQuery;
        this.items.forEach(function (item, idx) {
            var cls = 'rng-row';
            if (idx === self.cursor) cls += ' rng-row-cursor';
            if (self.selected[item.id]) cls += ' rng-row-selected';
            if (item.type === 'dir') cls += ' rng-row-dir';
            var row = el('div', { className: cls, 'data-idx': idx,
                onClick: function () { self.cursor = idx; self.renderPane2(); self.updatePreview(); self.updateStatus(); },
                onDblclick: function () { self.cursor = idx; self.enterItem(); }
            });
            var marker = self.selected[item.id] ? '&gt;' : '&nbsp;';
            var isDir = item.type === 'dir';
            var size = isDir ? '   --' : padLeft(formatSize(item.size), 5);
            var date = isDir ? '           ' : formatDate(item.mtime);
            var name = item.name + (isDir ? '/' : '');
            var nameHtml = fq ? fuzzyHighlight(fq, name) : esc(name);
            // For global search results from other namespaces, show the full path
            var nsHint = '';
            if (item._global && item.id && item.id.indexOf(':') >= 0) {
                var ns = item.id.substring(0, item.id.lastIndexOf(':'));
                nsHint = '<span class="rng-ns-hint">' + esc(ns) + '/</span>';
            }
            row.innerHTML =
                '<span class="rng-marker">' + marker + '</span>' +
                '<span class="rng-perms">' + getPerms(item) + '</span>' +
                '<span class="rng-size">' + esc(size) + '</span>' +
                '<span class="rng-date">' + esc(date) + '</span>' +
                '<span class="rng-icon">' + getFileIcon(item) + '</span>' +
                nsHint +
                '<span class="rng-fname' + (isDir ? ' rng-dirname' : '') + '">' + nameHtml + '</span>';
            self.pane2List.appendChild(row);
        });
        var cr = this.pane2List.querySelector('.rng-row-cursor');
        if (cr) cr.scrollIntoView({ block: 'nearest' });
    };
    Ranger.prototype.updatePreview = function () {
        var item = this.items[this.cursor];
        this.previewContent.innerHTML = '';
        if (!item) { this.previewContent.innerHTML = '<div class="rng-preview-empty">~\n~\n~\n~\n~</div>'; return; }

        // Zip directory — show contents preview
        if (item.type === 'dir' && item._zipEntry) {
            this.previewContent.innerHTML = '<div class="rng-preview-loading">loading\u2026</div>';
            var self = this;
            Ajax.call('zip_list', { media: this.zipMediaId, path: item._zipPath }, function (data) {
                var lines = [];
                (data.dirs || []).forEach(function (d) { lines.push('<div class="rng-preview-line rng-dirname">\uD83D\uDCC1\uFE0F ' + esc(d.name) + '/</div>'); });
                (data.files || []).forEach(function (f) { lines.push('<div class="rng-preview-line">' + getFileIcon(f) + ' ' + esc(f.name) + ' <span class="rng-dim">' + formatSize(f.size) + '</span></div>'); });
                if (!lines.length) lines.push('<div class="rng-preview-line rng-dim">(empty)</div>');
                self.previewContent.innerHTML = lines.join('');
            }, function () { self.previewContent.innerHTML = '<div class="rng-dim">(cannot read)</div>'; });
            return;
        }

        // Zip file entry — show info, preview image/text, download link
        if (item._zipEntry && item.type === 'file') {
            var zipFileUrl = DOKU_BASE + 'doku.php?do=mediaplus_zipfile'
                + '&media=' + encodeURIComponent(item._zipMediaId)
                + '&entry=' + encodeURIComponent(item._zipPath);
            var zipDlUrl = zipFileUrl + '&download=1';

            var info = ['<div class="rng-preview-meta">'];
            info.push('<div><span class="rng-label">\uD83D\uDCE6\uFE0F</span> ' + esc(this.zipName) + '</div>');
            info.push('<div><span class="rng-label">File:</span> ' + esc(item._zipPath) + '</div>');
            info.push('<div><span class="rng-label">Size:</span> ' + formatSize(item.size) + '</div>');
            info.push('<div style="margin-top:6px"><a href="' + escAttr(zipDlUrl) + '" target="_blank" style="color:var(--rng-accent);text-decoration:underline">\u2B07 Download</a></div>');
            info.push('<div class="rng-dim" style="margin-top:4px">x: extract to ' + esc(this.currentNs || 'root') + '</div>');
            info.push('</div>');

            var ext = (item.ext || '').toLowerCase();
            var imageExts = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg'];
            var textExts = ['txt', 'md', 'csv', 'json', 'xml', 'html', 'htm', 'css', 'js', 'php', 'py', 'sh', 'ini', 'conf', 'log', 'yaml', 'yml'];

            if (imageExts.indexOf(ext) >= 0) {
                info.push('<div class="rng-preview-image"><img src="' + escAttr(zipFileUrl) + '" alt="' + escAttr(item.name) + '" /></div>');
            } else if (textExts.indexOf(ext) >= 0) {
                info.push('<div class="rng-preview-loading">Loading text\u2026</div>');
            }

            this.previewContent.innerHTML = info.join('');

            // Load text preview async
            if (textExts.indexOf(ext) >= 0) {
                var self = this;
                var txhr = new XMLHttpRequest();
                txhr.open('GET', zipFileUrl, true);
                txhr.onreadystatechange = function () {
                    if (txhr.readyState !== 4 || txhr.status !== 200) return;
                    var text = txhr.responseText;
                    if (text.length > 10000) text = text.substring(0, 10000) + '\n\u2026 (truncated)';
                    var pre = document.createElement('pre');
                    pre.className = 'rng-preview-text';
                    pre.textContent = text;
                    // Replace the "Loading text" placeholder
                    var loading = self.previewContent.querySelector('.rng-preview-loading');
                    if (loading) loading.parentNode.replaceChild(pre, loading);
                    else self.previewContent.appendChild(pre);
                };
                txhr.send();
            }
            return;
        }

        if (item.type === 'dir') {
            this.previewContent.innerHTML = '<div class="rng-preview-loading">loading\u2026</div>';
            var self = this;
            Ajax.call('list', { ns: item.id, sort: 'name', order: 'asc', filter: '' }, function (data) {
                var lines = [];
                (data.dirs || []).forEach(function (d) { lines.push('<div class="rng-preview-line rng-dirname">\uD83D\uDCC1\uFE0F ' + esc(d.name) + '/</div>'); });
                (data.files || []).forEach(function (f) { lines.push('<div class="rng-preview-line">' + getFileIcon(f) + ' ' + esc(f.name) + '</div>'); });
                if (!lines.length) lines.push('<div class="rng-preview-line rng-dim">(empty)</div>');
                self.previewContent.innerHTML = lines.join('');
            }, function () { self.previewContent.innerHTML = '<div class="rng-dim">(cannot read)</div>'; });
            return;
        }
        var info = ['<div class="rng-preview-meta">'];
        info.push('<div><span class="rng-label">File:</span> ' + esc(item.name) + '</div>');
        info.push('<div><span class="rng-label">Type:</span> ' + esc(item.mime || item.ext) + '</div>');
        info.push('<div><span class="rng-label">Size:</span> ' + esc(formatSize(item.size)) + '</div>');
        info.push('<div><span class="rng-label">Date:</span> ' + esc(formatDate(item.mtime)) + '</div>');
        if (item.width && item.height) info.push('<div><span class="rng-label">Dims:</span> ' + item.width + '\u00D7' + item.height + '</div>');
        info.push('<div><span class="rng-label">ID:</span> <code>' + esc(item.id) + '</code></div>');
        info.push('<div><span class="rng-label">Perm:</span> ' + getPerms(item) + '</div>');
        info.push('</div>');
        if (item.isImage && item.url) info.push('<div class="rng-preview-image"><img src="' + escAttr(item.url) + '" alt="' + escAttr(item.name) + '" /></div>');
        this.previewContent.innerHTML = info.join('');
    };
    Ranger.prototype.updatePath = function () {
        if (this.zipMode) {
            var zp = '/' + (this.currentNs ? this.currentNs.split(':').join('/') + '/' : '') + this.zipName;
            if (this.zipPath) zp += '/' + this.zipPath;
            this.pathEl.textContent = '\uD83D\uDCE6 ' + zp;
        } else {
            this.pathEl.textContent = '/' + (this.currentNs ? this.currentNs.split(':').join('/') : '');
        }
    };
    Ranger.prototype.updateStatus = function () {
        var item = this.items[this.cursor];
        var selCount = Object.keys(this.selected).length;
        var total = this.fuzzyQuery ? this.items.length + '/' + this.allItems.length : String(this.items.length);
        this.statusLeft.textContent = this.items.length ? (this.cursor + 1) + '/' + total : '0/' + total;
        if (this.fuzzyQuery) {
            this.statusCenter.textContent = '/' + this.fuzzyQuery + '  [' + this.items.length + ' matches]';
        } else {
            this.statusCenter.textContent = this.message || (item ? item.name + (item.type === 'dir' ? '/' : '') : '');
        }
        var parts = [];
        if (selCount > 0) parts.push(selCount + ' sel');
        if (this.visualMode) parts.push('[VISUAL]');
        if (this.revMode) parts.push('[REVISIONS]');
        if (this.usageMode) parts.push('[USAGE]');
        if (this.keepOpen) parts.push('[KEEP]');
        if (this.zipMode) parts.push('[ZIP]');
        if (this.scrapeMode) parts.push('[SCRAPE]');
        if (this.moveClipboard && this.moveClipboard.length) parts.push('[CUT ' + this.moveClipboard.length + ']');
        parts.push('sort:' + this.sortField);
        parts.push('v2.22.1');
        this.statusRight.textContent = parts.join('  ');
        this.sortEl.textContent = '[' + this.sortField + ':' + this.sortOrder + ']';
        var filterParts = [];
        if (this.filterType) filterParts.push(this.filterType);
        if (this.fuzzyQuery) filterParts.push('/' + this.fuzzyQuery);
        this.filterEl.textContent = filterParts.length ? '[' + filterParts.join(' ') + ']' : '';
    };
    Ranger.prototype.showMsg = function (msg) {
        var self = this; this.message = msg; this.updateStatus();
        if (msg) {
            var ts = new Date();
            var time = ('0' + ts.getHours()).slice(-2) + ':' + ('0' + ts.getMinutes()).slice(-2) + ':' + ('0' + ts.getSeconds()).slice(-2);
            this.msgLog.push({ time: time, msg: msg });
            if (this.msgLog.length > 200) this.msgLog.shift();
        }
        clearTimeout(this.messageTimer);
        this.messageTimer = setTimeout(function () { self.message = ''; self.updateStatus(); }, 3000);
    };

    // ── Keyboard ──
    Ranger.prototype.handleKey = function (e) {
        if (this.destroyed) return;
        if (this.viewerOpen) return; // FileViewer has focus
        var ae = document.activeElement;
        // Only bail if focus is on an input/textarea/select that is NOT our cmdInput
        if (ae && ae !== this.cmdInput &&
            (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT') &&
            !this.container.contains(ae)) return;
        if (ae === this.cmdInput) return;

        // ── Help mode — scroll with j/k/arrows, close with ?/q/Escape/h ──
        if (this.helpOpen) {
            e.preventDefault(); e.stopImmediatePropagation();
            if (e.key === '?' || e.key === 'q' || e.key === 'Escape' || e.key === 'h' || e.key === 'ArrowLeft') {
                this.closeHelp();
                return;
            }
            var sp = this.pane3;
            var step = 40;
            var pageStep = sp.clientHeight * 0.8;
            switch (e.key) {
                case 'j': case 'ArrowDown': sp.scrollTop += step; break;
                case 'k': case 'ArrowUp': sp.scrollTop -= step; break;
                case 'PageDown': case ' ': sp.scrollTop += pageStep; break;
                case 'PageUp': sp.scrollTop -= pageStep; break;
                case 'g': case 'Home': sp.scrollTop = 0; break;
                case 'G': case 'End': sp.scrollTop = sp.scrollHeight; break;
            }
            return;
        }

        // ── Log mode — same scrolling, L/q/Escape to close ──
        if (this.logOpen) {
            e.preventDefault(); e.stopImmediatePropagation();
            if (e.key === 'L' || e.key === 'q' || e.key === 'Escape' || e.key === 'h' || e.key === 'ArrowLeft') {
                this.closeLog();
                return;
            }
            var sp2 = this.pane3;
            var step2 = 40;
            var pageStep2 = sp2.clientHeight * 0.8;
            switch (e.key) {
                case 'j': case 'ArrowDown': sp2.scrollTop += step2; break;
                case 'k': case 'ArrowUp': sp2.scrollTop -= step2; break;
                case 'PageDown': case ' ': sp2.scrollTop += pageStep2; break;
                case 'PageUp': sp2.scrollTop -= pageStep2; break;
                case 'g': case 'Home': sp2.scrollTop = 0; break;
                case 'G': case 'End': sp2.scrollTop = sp2.scrollHeight; break;
            }
            return;
        }

        // ── Settings mode — scroll, q/Escape to close ──
        if (this.settingsOpen) {
            e.preventDefault(); e.stopImmediatePropagation();
            if (e.key === 'q' || e.key === 'Escape' || e.key === 'h' || e.key === 'ArrowLeft') {
                this.closeSettings();
                return;
            }
            var sp3 = this.pane3;
            var step3 = 40;
            var pageStep3 = sp3.clientHeight * 0.8;
            switch (e.key) {
                case 'j': case 'ArrowDown': sp3.scrollTop += step3; break;
                case 'k': case 'ArrowUp': sp3.scrollTop -= step3; break;
                case 'PageDown': case ' ': sp3.scrollTop += pageStep3; break;
                case 'PageUp': sp3.scrollTop -= pageStep3; break;
                case 'g': case 'Home': sp3.scrollTop = 0; break;
                case 'G': case 'End': sp3.scrollTop = sp3.scrollHeight; break;
            }
            return;
        }

        // ── Revision browsing mode ──
        if (this.revMode) {
            e.preventDefault(); e.stopImmediatePropagation();
            // Handle dd combo
            if (this.revKeyBuffer) {
                clearTimeout(this.revKeyTimer);
                var combo = this.revKeyBuffer + e.key;
                this.revKeyBuffer = '';
                if (combo === 'dd') { this.revDeleteCurrent(); }
                else if (combo === 'cc') { this.revRestoreCurrent(); }
                return;
            }
            switch (e.key) {
                case 'j': case 'ArrowDown':
                    this.revMoveCursor(1); break;
                case 'k': case 'ArrowUp':
                    this.revMoveCursor(-1); break;
                case 'l': case 'ArrowRight': case 'Enter':
                    this.revOpenCurrent(); break;
                case 'g':
                    this.revCursor = 0; this.revRenderCursor(); break;
                case 'G':
                    this.revCursor = this.revData.length - 1; this.revRenderCursor(); break;
                case 'Escape': case 'q': case 'h': case 'ArrowLeft':
                    this.exitRevMode(); break;
                case 'd': case 'c':
                    this.revKeyBuffer = e.key;
                    var s = this; this.revKeyTimer = setTimeout(function () { s.revKeyBuffer = ''; }, 800);
                    break;
            }
            return;
        }

        // ── Usage browsing mode ──
        if (this.usageMode) {
            e.preventDefault(); e.stopImmediatePropagation();
            switch (e.key) {
                case 'j': case 'ArrowDown':
                    this.usageMoveCursor(1); break;
                case 'k': case 'ArrowUp':
                    this.usageMoveCursor(-1); break;
                case 'l': case 'ArrowRight': case 'Enter':
                    this.usageOpenCurrent(); break;
                case 'g':
                    this.usageCursor = 0; this.usageRenderCursor(); break;
                case 'G':
                    this.usageCursor = this.usageData.length - 1; this.usageRenderCursor(); break;
                case 'Escape': case 'q': case 'h': case 'ArrowLeft':
                    this.exitUsageMode(); break;
            }
            return;
        }

        // ── Scrape browsing mode ──
        if (this.scrapeMode) {
            e.preventDefault(); e.stopImmediatePropagation();
            switch (e.key) {
                case 'j': case 'ArrowDown':
                    this.scrapeMoveCursor(1); break;
                case 'k': case 'ArrowUp':
                    this.scrapeMoveCursor(-1); break;
                case ' ':
                    this.scrapeToggleSelect(); break;
                case 'Enter':
                    this.scrapeUploadSelected(); break;
                case 'a':
                    if (e.ctrlKey) { this.scrapeSelectAll(); }
                    break;
                case 'g':
                    this.scrapeCursor = 0; this.scrapeRenderCursor(); break;
                case 'G':
                    this.scrapeCursor = this.scrapeData.length - 1; this.scrapeRenderCursor(); break;
                case 'Escape': case 'q': case 'h': case 'ArrowLeft':
                    this.exitScrapeMode(); break;
            }
            return;
        }

        var key = e.key;
        if (this.keyBuffer) {
            clearTimeout(this.keyTimer); var combo = this.keyBuffer + key; this.keyBuffer = '';
            e.preventDefault();
            if (combo === 'gg') { this.cursor = 0; this.renderPane2(); this.updatePreview(); this.updateStatus(); }
            else if (combo === 'dd') this.deleteCurrent();
            else if (combo === 'yy') this.yankCurrent();
            else if (combo === 'pp') this.pasteMove();
            return;
        }
        switch (key) {
            case 'j': case 'ArrowDown': e.preventDefault(); e.stopPropagation(); this.moveCursor(1); break;
            case 'k': case 'ArrowUp': e.preventDefault(); e.stopPropagation(); this.moveCursor(-1); break;
            case 'PageDown': e.preventDefault(); e.stopPropagation(); this.moveCursor(Math.max(10, Math.floor(this.items.length / 4))); break;
            case 'PageUp': e.preventDefault(); e.stopPropagation(); this.moveCursor(-Math.max(10, Math.floor(this.items.length / 4))); break;
            case 'Home': e.preventDefault(); e.stopPropagation(); this.cursor = 0; this.renderPane2(); this.updatePreview(); this.updateStatus(); break;
            case 'End': e.preventDefault(); e.stopPropagation(); this.cursor = Math.max(0, this.items.length - 1); this.renderPane2(); this.updatePreview(); this.updateStatus(); break;
            case 'h': case 'ArrowLeft':
                e.preventDefault();
                if (this.zipMode) this._zipGoUp();
                else this.goParent();
                break;
            case 'l': case 'ArrowRight': case 'Enter': e.preventDefault(); this.enterItem(); break;
            case 'G': e.preventDefault(); this.cursor = this.items.length - 1; this.renderPane2(); this.updatePreview(); this.updateStatus(); break;
            case '/': e.preventDefault(); this.enterSearch(); break;
            case 'n': e.preventDefault(); this.nextMatch(1); break;
            case 'N': e.preventDefault(); this.nextMatch(-1); break;
            case ' ': e.preventDefault(); e.stopPropagation(); this.toggleSel(); break;
            case 'v': case 'V': e.preventDefault(); this.toggleVisual(); break;
            case 'u': e.preventDefault(); this.fileInput.click(); break;
            case 'r': e.preventDefault(); this.renamePrompt(); break;
            case 'o': e.preventDefault(); this.cycleSort(); break;
            case 'O': e.preventDefault(); this.cycleOrder(); break;
            case 'f': e.preventDefault(); this.cycleFilter(); break;
            case 'i': e.preventDefault(); this.openInsertDialog(); break;
            case 'I': e.preventDefault(); this.batchInsert(); break;
            case 'K': e.preventDefault(); this.toggleKeepOpen(); break;
            case 'L': e.preventDefault(); this.showLog(); break;
            case 'E': e.preventDefault(); this.openExternalEditor(); break;
            case 'A': e.preventDefault(); this.showRevisions(); break;
            case 'U': e.preventDefault(); this.showUsage(); break;
            case 'D':
                e.preventDefault();
                if (this.zipMode) { this._zipDownloadCurrent(); }
                else { this.downloadSelected(); }
                break;
            case 'S': e.preventDefault(); var self3 = this; this.showPrompt('scrape url: ', '', function (u) { if (u) self3.startScrape(u); }); break;
            case ':': e.preventDefault(); this.enterCmd(); break;
            case 'T': e.preventDefault(); this.cycleTheme(); break;
            case '?': e.preventDefault(); this.showHelp(); break;
            case 'Escape':
                e.preventDefault();
                if (this.zipMode) { this._exitZip(); }
                else if (this.fuzzyQuery) { this.clearFuzzyFilter(); }
                else if (Object.keys(this.selected).length) { this.selected = {}; this.renderPane2(); this.updateStatus(); this.showMsg('Selection cleared'); }
                else if (this.moveClipboard.length) { this.moveClipboard = []; this.updateStatus(); this.showMsg('Cut cancelled'); }
                else if (this.isPopup) { this.close(); }
                break;
            case 'q':
                e.preventDefault();
                if (this.zipMode) { this._zipGoUp(); }
                else if (this.fuzzyQuery) { this.clearFuzzyFilter(); }
                else if (Object.keys(this.selected).length) { this.selected = {}; this.renderPane2(); this.updateStatus(); this.showMsg('Selection cleared'); }
                else if (this.moveClipboard.length) { this.moveClipboard = []; this.updateStatus(); this.showMsg('Cut cancelled'); }
                else if (this.isPopup) { this.close(); }
                break;
            case 'x':
                e.preventDefault();
                if (this.zipMode) { this._zipExtractSelected(); }
                break;
            case 'a':
                if (e.ctrlKey) {
                    e.preventDefault();
                    var self2 = this;
                    this.items.forEach(function (item) { self2.selected[item.id] = true; });
                    this.renderPane2(); this.updateStatus();
                    this.showMsg('Selected all (' + Object.keys(this.selected).length + ')');
                } else {
                    e.preventDefault(); this.mkdirPrompt();
                }
                break;
            case 'Backspace':
                e.preventDefault();
                if (this.fuzzyQuery) {
                    this.fuzzyQuery = this.fuzzyQuery.slice(0, -1);
                    this.applyFuzzyFilter();
                    if (!this.fuzzyQuery) this.clearFuzzyFilter();
                }
                break;
            case 'g': case 'd': case 'y': case 'p':
                e.preventDefault(); this.keyBuffer = key;
                var s = this; this.keyTimer = setTimeout(function () { s.keyBuffer = ''; }, 800);
                break;
        }
    };

    // ── Cursor ──
    Ranger.prototype.moveCursor = function (d) {
        if (!this.items.length) return;
        var nc = Math.max(0, Math.min(this.items.length - 1, this.cursor + d));
        if (nc === this.cursor) return;
        if (this.visualMode) {
            var lo = Math.min(this.visualAnchor, nc), hi = Math.max(this.visualAnchor, nc);
            this.selected = {};
            for (var i = lo; i <= hi; i++) this.selected[this.items[i].id] = true;
        }
        this.cursor = nc; this.renderPane2(); this.updatePreview(); this.updateStatus();
    };
    Ranger.prototype.goParent = function () {
        if (!this.currentNs) return;
        // Remember the folder we're leaving so the cursor lands on it
        this._pendingSelect = this.currentNs;
        var p = this.currentNs.indexOf(':') >= 0 ? this.currentNs.substring(0, this.currentNs.lastIndexOf(':')) : '';
        this.navigate(p);
    };
    Ranger.prototype.enterItem = function () {
        var item = this.items[this.cursor]; if (!item) return;
        if (item._zipEntry) {
            if (item.type === 'dir') this._zipNavigate(item._zipPath);
            else this.openViewer(item);
            return;
        }
        if (item.type === 'dir') { this.navigate(item.id); }
        else if (item._global) {
            var ns = item.id.indexOf(':') >= 0 ? item.id.substring(0, item.id.lastIndexOf(':')) : '';
            this._pendingSelect = item.id;
            this.clearFuzzyFilter();
            this.navigate(ns);
        }
        else if (item.ext && item.ext.toLowerCase() === 'zip') {
            this._enterZip(item);
        }
        else if (this.insertCallback) { this.openInsertDialog(); }
        else { this.openViewer(item); }
    };

    /** Open insert dialog for current file */
    Ranger.prototype.openInsertDialog = function () {
        var item = this.items[this.cursor];
        if (!item || item.type === 'dir') { this.showMsg('Select a file to insert'); return; }
        if (!this.insertCallback) {
            // No editor context — yank syntax to clipboard instead
            this.yankSyntax();
            return;
        }
        var self = this;
        var hasMultiSel = Object.keys(this.selected).length > 1;
        this.viewerOpen = true;
        var dlg = new InsertDialog(item, function (syntax) {
            self.viewerOpen = false;
            self.insertCallback(syntax);

            // Deselect the just-inserted file
            delete self.selected[item.id];
            var remaining = Object.keys(self.selected);

            if (remaining.length > 0) {
                // More selected files — advance to the next one regardless of K
                var found = false;
                for (var i = self.cursor + 1; i < self.items.length; i++) {
                    if (self.selected[self.items[i].id]) { self.cursor = i; found = true; break; }
                }
                if (!found) {
                    for (var i = 0; i < self.cursor; i++) {
                        if (self.selected[self.items[i].id]) { self.cursor = i; found = true; break; }
                    }
                }
                self.renderPane2(); self.updatePreview(); self.updateStatus();
                self.showMsg('Inserted \u2014 ' + remaining.length + ' remaining (i to continue)');
                self.container.focus();
            } else if (hasMultiSel || self.keepOpen) {
                // Was multi-select batch (now done) or K is on — stay open
                self.renderPane2(); self.updateStatus();
                self.showMsg(hasMultiSel ? 'All selected files inserted' : 'Inserted \u2014 manager kept open (K to toggle)');
                self.container.focus();
            } else {
                // Single file, K off — close
                self.close();
            }
        }, function () {
            self.viewerOpen = false;
            self.container.focus();
        });
        dlg.open();
    };

    /** Open the floating file viewer for the current item */
    Ranger.prototype.openViewer = function (item) {
        if (!item || item.type === 'dir') return;
        var imageItems = this.items.filter(function (f) { return f.type === 'file'; });
        var idx = 0;
        for (var i = 0; i < imageItems.length; i++) {
            if (imageItems[i].id === item.id) { idx = i; break; }
        }
        var self = this;
        this.viewerOpen = true;
        var viewer = new FileViewer(imageItems, idx, function () {
            self.loadCurrent();
        }, function () {
            // onClose callback
            self.viewerOpen = false;
        });
        viewer.open();
    };

    // ── Selection ──
    Ranger.prototype.toggleSel = function () {
        var item = this.items[this.cursor]; if (!item) return;
        if (this.selected[item.id]) delete this.selected[item.id];
        else this.selected[item.id] = true;
        this.moveCursor(1);
    };
    Ranger.prototype.toggleVisual = function () {
        this.visualMode = !this.visualMode;
        if (this.visualMode) { this.visualAnchor = this.cursor; this.selected = {}; this.selected[this.items[this.cursor].id] = true; this.showMsg('-- VISUAL --'); }
        else this.showMsg('');
        this.renderPane2(); this.updateStatus();
    };

    // ── Fuzzy Filter ──

    /** Simple fuzzy match: all chars in query appear in order in target */
    function fuzzyMatch(query, target) {
        var q = query.toLowerCase();
        var t = target.toLowerCase();
        var qi = 0;
        for (var ti = 0; ti < t.length && qi < q.length; ti++) {
            if (t[ti] === q[qi]) qi++;
        }
        return qi === q.length;
    }

    /** Score a fuzzy match (lower = better). Consecutive char matches score higher. */
    function fuzzyScore(query, target) {
        var q = query.toLowerCase();
        var t = target.toLowerCase();
        var score = 0, qi = 0, lastMatchIdx = -10;
        for (var ti = 0; ti < t.length && qi < q.length; ti++) {
            if (t[ti] === q[qi]) {
                // Bonus for consecutive matches
                score -= (ti === lastMatchIdx + 1) ? 5 : 0;
                // Bonus for match at start
                score -= (ti === 0) ? 10 : 0;
                score += ti; // Penalty for late matches
                lastMatchIdx = ti;
                qi++;
            }
        }
        return qi === q.length ? score : 99999;
    }

    /** Return HTML with matched characters highlighted */
    function fuzzyHighlight(query, target) {
        var q = query.toLowerCase();
        var t = target.toLowerCase();
        var result = '';
        var qi = 0;
        for (var ti = 0; ti < target.length; ti++) {
            if (qi < q.length && t[ti] === q[qi]) {
                result += '<b class="rng-hl">' + esc(target[ti]) + '</b>';
                qi++;
            } else {
                result += esc(target[ti]);
            }
        }
        return result;
    }

    Ranger.prototype.enterSearch = function () {
        this.fuzzyActive = true;
        this.fuzzyQuery = '';
        this._searchTimer = null;
        this._globalResults = [];
        this.cmdLine.style.display = 'flex';
        this.cmdPrefix.textContent = '/';
        this.cmdInput.value = '';
        this.cmdInput.focus();
        var self = this;

        // Live filter as you type
        this.cmdInput.oninput = function () {
            self.fuzzyQuery = self.cmdInput.value;
            self.applyFuzzyFilter();

            // Debounced global search for 2+ char queries
            clearTimeout(self._searchTimer);
            if (self.fuzzyQuery.length >= 2) {
                self._searchTimer = setTimeout(function () {
                    self._fireGlobalSearch(self.fuzzyQuery);
                }, 300);
            } else {
                self._globalResults = [];
            }
        };

        this.cmdInput.onkeydown = function (e) {
            if (e.key === 'Enter') {
                // Accept filter and exit cmdline (filter stays active)
                e.preventDefault(); e.stopImmediatePropagation();
                self.exitCmd();
                if (!self.fuzzyQuery) {
                    self.clearFuzzyFilter();
                }
            } else if (e.key === 'Escape') {
                // Clear filter entirely
                e.preventDefault(); e.stopImmediatePropagation();
                self.clearFuzzyFilter();
                self.exitCmd();
            } else if (e.key === 'ArrowDown' || (e.key === 'j' && e.ctrlKey)) {
                e.preventDefault();
                self.moveCursor(1);
            } else if (e.key === 'ArrowUp' || (e.key === 'k' && e.ctrlKey)) {
                e.preventDefault();
                self.moveCursor(-1);
            }
        };
    };

    Ranger.prototype._fireGlobalSearch = function (query) {
        var self = this;
        Ajax.call('search', { q: query, ns: '', filter: this.filterType }, function (data) {
            // Only apply if query hasn't changed while we waited
            if (self.fuzzyQuery !== query) return;
            self._globalResults = (data.files || []).map(function (f) {
                f.type = f.type || 'file';
                f._global = true;
                return f;
            });
            self.applyFuzzyFilter();
        }, function () {});
    };

    Ranger.prototype.applyFuzzyFilter = function () {
        var q = this.fuzzyQuery;
        if (!q) {
            this.items = this.allItems.slice();
            this._globalResults = [];
        } else {
            // Local matches first
            var local = this.allItems.filter(function (item) {
                return fuzzyMatch(q, item.name);
            });
            local.sort(function (a, b) {
                return fuzzyScore(q, a.name) - fuzzyScore(q, b.name);
            });

            // Merge global results, deduplicating by ID
            var localIds = {};
            local.forEach(function (item) { localIds[item.id] = true; });

            var global = (this._globalResults || []).filter(function (item) {
                return !localIds[item.id];
            });
            global.sort(function (a, b) {
                return fuzzyScore(q, a.name) - fuzzyScore(q, b.name);
            });

            this.items = local.concat(global);
        }
        this.cursor = 0;
        this.renderPane2();
        this.updatePreview();
        var localCount = this.allItems.filter(function (item) {
            return q ? fuzzyMatch(q, item.name) : true;
        }).length;
        var globalCount = this.items.length - localCount;
        var msg = q ? ('/' + q + '  [' + this.items.length + ' matches' +
            (globalCount > 0 ? ', ' + globalCount + ' from other folders' : '') + ']') : '';
        this.statusCenter.textContent = msg;
    };

    Ranger.prototype.clearFuzzyFilter = function () {
        this.fuzzyQuery = '';
        this.fuzzyActive = false;
        this._globalResults = [];
        clearTimeout(this._searchTimer);
        this.items = this.allItems.slice();
        if (this.cursor >= this.items.length) this.cursor = Math.max(0, this.items.length - 1);
        this.renderPane2();
        this.updatePreview();
        this.updateStatus();
    };

    // n/N cycle through matches (jump to next/prev item whose name matches)
    Ranger.prototype.nextMatch = function (dir) {
        if (!this.fuzzyQuery || this.items.length <= 1) return;
        this.cursor = (this.cursor + dir + this.items.length) % this.items.length;
        this.renderPane2(); this.updatePreview(); this.updateStatus();
    };

    // ── Command mode ──
    Ranger.prototype.enterCmd = function () {
        this.cmdLine.style.display = 'flex'; this.cmdPrefix.textContent = ':';
        this.cmdInput.value = ''; this.cmdInput.oninput = null;
        this.cmdInput.focus();
        var self = this;
        this.cmdInput.onkeydown = function (e) {
            if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); self.execCmd(); }
            else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); self.exitCmd(); }
        };
    };
    Ranger.prototype.exitCmd = function () {
        this.cmdInput.oninput = null;
        this.cmdInput.onkeydown = null;
        this.cmdLine.style.display = 'none'; this.cmdInput.blur(); this.container.focus();
    };
    Ranger.prototype.execCmd = function () {
        var cmd = this.cmdInput.value.trim(); this.exitCmd(); if (!cmd) return;
        var p = cmd.split(/\s+/), v = p[0].toLowerCase();
        switch (v) {
            case 'q': case 'quit': if (this.isPopup) this.close(); break;
            case 'cd': if (p[1] === '..') this.goParent(); else this.navigate(p[1] || ''); break;
            case 'mkdir': if (p[1]) this.doMkdir(p[1]); break;
            case 'rm': case 'delete': this.deleteCurrent(); break;
            case 'mv': case 'rename': if (p[1]) this.doRename(p[1]); else this.renamePrompt(); break;
            case 'sort': if (p[1]) { this.sortField = p[1]; this.loadCurrent(); } break;
            case 'filter': this.filterType = p[1] || ''; this.loadCurrent(); break;
            case 'upload': this.fileInput.click(); break;
            case 'usage': this.showUsage(); break;
            case 'revisions': case 'revs': case 'archive': this.showRevisions(); break;
            case 'edit': this.openEditor(); break;
            case 'insert': this.openInsertDialog(); break;
            case 'theme':
                if (p[1] && this.themes.indexOf(p[1]) >= 0) {
                    this.themeIdx = this.themes.indexOf(p[1]);
                    this.applyTheme();
                    this._saveTheme();
                    this.showMsg('Theme: ' + this.themeNames[p[1]]);
                } else {
                    this.cycleTheme();
                }
                break;
            case 'help': this.showHelp(); break;
            case 'preview': this.togglePreview(); break;
            case 'log': this.showLog(); break;
            case 'settings': case 'info': case 'config': this.showSettings(); break;
            case 'zip':
                var zItem = this.items[this.cursor];
                if (zItem && zItem.ext && zItem.ext.toLowerCase() === 'zip') this._enterZip(zItem);
                else this.showMsg('Cursor not on a zip file');
                break;
            case 'scrape':
                var scrapeUrl = cmd.substring(cmd.indexOf(' ') + 1).trim();
                if (scrapeUrl && scrapeUrl !== 'scrape') this.startScrape(scrapeUrl);
                else { var s2 = this; this.showPrompt('scrape url: ', '', function (u) { if (u) s2.startScrape(u); }); }
                break;
            default: this.showMsg('Unknown: ' + v);
        }
    };

    // ── File ops ──
    Ranger.prototype.deleteCurrent = function () {
        var ids = Object.keys(this.selected);
        if (!ids.length) { var item = this.items[this.cursor]; if (!item) return; ids = [item.id]; }
        var label = ids.length === 1 ? (this.items.find(function (i) { return i.id === ids[0]; }) || {}).name || ids[0] : ids.length + ' item(s)';
        var self = this;
        this.showConfirm('Delete ' + label + '? (y/N) ', function () {
            Ajax.call('delete', { ids: ids }, function (data) {
                var ok = data.results.filter(function (r) { return r.success; }).length;
                var failed = data.results.filter(function (r) { return !r.success; });
                self.selected = {};
                // Clear fuzzy filter so reloaded list isn't stale-filtered
                self.fuzzyQuery = '';
                self.fuzzyActive = false;
                if (failed.length) {
                    self.showMsg(ok + ' deleted, ' + failed.length + ' failed: ' + failed.map(function (r) { return r.error; }).join('; '));
                } else {
                    self.showMsg(ok + ' deleted');
                }
                self.loadCurrent(); self.loadParent();
            }, function (err) { self.showMsg('Error: ' + err); });
        });
    };
    Ranger.prototype.renamePrompt = function () {
        var item = this.items[this.cursor]; if (!item) return;
        if (item._zipEntry) { this.showMsg('Cannot rename inside zip'); return; }
        var self = this;
        if (item.type === 'dir') {
            var dirName = item.name || item.id.split(':').pop();
            this.showPrompt('rename folder: ', dirName, function (n) {
                if (n && n !== dirName) self.doRenameNs(item.id, n);
            });
        } else {
            this.showPrompt('rename: ', item.name, function (n) { if (n && n !== item.name) self.doRename(n); });
        }
    };
    Ranger.prototype.doRenameNs = function (ns, newName) {
        var self = this;
        this.showMsg('Renaming folder\u2026');
        Ajax.call('rename_ns', { ns: ns, newname: newName }, function (data) {
            self.showMsg(data.moved + ' file(s) moved to ' + data.newNs + '/');
            // Navigate to parent and refresh
            var parentNs = data.newNs.indexOf(':') >= 0 ? data.newNs.substring(0, data.newNs.lastIndexOf(':')) : '';
            self._pendingSelect = data.newNs;
            self.navigate(parentNs);

            if (data.affectedPages > 0 && data.mappings && data.mappings.length) {
                self.showPrompt('Update references in ' + data.affectedPages + ' page(s)? (y/n): ', '', function (v) {
                    if (v.toLowerCase() !== 'y') { self.showMsg('Renamed (references not updated)'); return; }
                    self.showMsg('Updating references\u2026');
                    Ajax.call('relink', { mappings: data.mappings }, function (rl) {
                        self.showMsg('Renamed, ' + rl.updated + ' page(s) updated');
                    }, function (err) { self.showMsg('Rename OK, relink error: ' + err); });
                });
            }
        }, function (e) { self.showMsg('Error: ' + e); });
    };
    Ranger.prototype.doRename = function (n) {
        var item = this.items[this.cursor]; if (!item) return; var self = this;
        Ajax.call('rename', { id: item.id, newname: n }, function (data) {
            self.loadCurrent();
            if (data.affectedPages > 0 && data.mappings && data.mappings.length) {
                self.showPrompt('Renamed. Update references in ' + data.affectedPages + ' page(s)? (y/n): ', '', function (v) {
                    if (v.toLowerCase() !== 'y') { self.showMsg('Renamed (references not updated)'); return; }
                    self.showMsg('Updating references\u2026');
                    Ajax.call('relink', { mappings: data.mappings }, function (rl) {
                        self.showMsg('Renamed, ' + rl.updated + ' page(s) updated');
                    }, function (err) { self.showMsg('Rename OK, relink error: ' + err); });
                });
            } else {
                self.showMsg('Renamed');
            }
        }, function (e) { self.showMsg('Error: ' + e); });
    };
    Ranger.prototype.mkdirPrompt = function () {
        var self = this;
        this.showPrompt('mkdir: ', '', function (n) { if (n) self.doMkdir(n); });
    };
    Ranger.prototype.doMkdir = function (n) {
        var self = this;
        Ajax.call('newfolder', { ns: this.currentNs, name: n }, function () { self.showMsg('Created ' + n + '/'); self.loadCurrent(); self.loadParent(); }, function (e) { self.showMsg('Error: ' + e); });
    };
    Ranger.prototype.yankCurrent = function () {
        // If files are selected, cut them for moving
        var ids = Object.keys(this.selected);
        if (ids.length > 0) {
            this.moveClipboard = ids;
            this.selected = {};
            this.renderPane2(); this.updateStatus();
            this.showMsg(ids.length + ' file(s) cut \u2014 navigate to destination, then pp to paste');
            return;
        }
        // No selection — cut the single file under cursor
        var item = this.items[this.cursor];
        if (!item || item.type === 'dir') return;
        this.moveClipboard = [item.id];
        this.updateStatus();
        this.showMsg('Cut: ' + item.name + ' \u2014 navigate to destination, then pp to paste');
    };
    Ranger.prototype.yankSyntax = function () {
        var item = this.items[this.cursor]; if (!item) return;
        var id = item.id.charAt(0) !== ':' ? ':' + item.id : item.id;
        var syn = '{{' + id + '}}';
        if (navigator.clipboard) navigator.clipboard.writeText(syn);
        this.showMsg('Yanked: ' + syn);
    };
    Ranger.prototype.pasteMove = function () {
        if (!this.moveClipboard.length) {
            this.showMsg('Nothing to paste \u2014 select files then yy to cut');
            return;
        }
        var self = this;
        var ids = this.moveClipboard;
        this.showMsg('Moving ' + ids.length + ' file(s) here\u2026');
        Ajax.call('move', { ids: ids, dest: this.currentNs }, function (data) {
            var ok = data.results.filter(function (r) { return r.success; }).length;
            self.moveClipboard = [];
            self.selected = {};
            self.loadCurrent();
            self.updateStatus();
            if (data.affectedPages > 0 && data.mappings && data.mappings.length) {
                self.showPrompt('Moved ' + ok + '. Update references in ' + data.affectedPages + ' page(s)? (y/n): ', '', function (v) {
                    if (v.toLowerCase() !== 'y') { self.showMsg(ok + ' moved (references not updated)'); return; }
                    self.showMsg('Updating references\u2026');
                    Ajax.call('relink', { mappings: data.mappings }, function (rl) {
                        self.showMsg(ok + ' moved, ' + rl.updated + ' page(s) updated');
                    }, function (err) { self.showMsg('Move OK, relink error: ' + err); });
                });
            } else {
                self.showMsg(ok + ' moved');
            }
        }, function (e) { self.moveClipboard = []; self.showMsg('Error: ' + e); });
    };
    Ranger.prototype.uploadFiles = function (files) {
        if (!files || !files.length) return; var self = this;
        var bigFiles = [];
        var serverMax = getConf('phpMaxUpload') || getConf('maxUpload') || 0;
        if (serverMax > 0) {
            for (var i = 0; i < files.length; i++) {
                if (files[i].size > serverMax) {
                    bigFiles.push(files[i].name + ' (' + formatSize(files[i].size) + ')');
                }
            }
            if (bigFiles.length) {
                self.showMsg('\u26A0 ' + bigFiles.length + ' file(s) exceed server limit of ' + formatSize(serverMax) + ': ' + bigFiles.join(', '));
                self.fileInput.value = '';
                return;
            }
        }

        // Copy files to array BEFORE clearing the input (clearing empties the FileList)
        var fileArr = [];
        for (var j = 0; j < files.length; j++) fileArr.push(files[j]);
        self.fileInput.value = '';

        var batchId = Date.now() + '_' + Math.random().toString(36).substring(2, 8);
        self.showMsg('Queuing ' + fileArr.length + ' file(s) for upload\u2026');

        UploadDB.addFiles(this.currentNs, fileArr, batchId, function (ids) {
            UploadDB.getAll(function (records) {
                var batchRecords = records.filter(function (r) { return r.batchId === batchId; });
                if (!batchRecords.length) { self.showMsg('Error: files not saved to queue'); return; }

                var onComplete = function (results) {
                    var ok = results.filter(function (r) { return r.success; }).length;
                    var failed = results.filter(function (r) { return !r.success; });
                    var uploadedIds = results.filter(function (r) { return r.success && r.file; })
                        .map(function (r) { return r.file.id; });

                    if (!self.destroyed) {
                        if (failed.length === 0) {
                            self.showMsg(ok + ' uploaded \u2014 press i to insert');
                        } else {
                            self.showMsg(ok + ' uploaded, ' + failed.length + ' failed');
                        }
                        if (uploadedIds.length > 1) self._pendingSelectMulti = uploadedIds;
                        else if (uploadedIds.length === 1) self._pendingSelect = uploadedIds[0];
                        self.loadCurrent();
                    }
                };

                // Stack into existing panel or create new one
                if (activeUploadPanel && activeUploadPanel.panel) {
                    activeUploadPanel.addRecords(batchRecords, onComplete);
                    self.showMsg(fileArr.length + ' file(s) added to upload queue');
                } else {
                    var panel = new UploadPanel(batchRecords, onComplete);
                    panel.start();
                    self.showMsg('Upload started');
                }
            });
        });
    };
    Ranger.prototype.showUsage = function () {
        var item = this.items[this.cursor]; if (!item || item.type === 'dir') { this.showMsg('Select a file first'); return; }
        var self = this;
        this.previewContent.innerHTML = '<div class="rng-preview-loading">Scanning\u2026</div>';
        Ajax.call('usage', { id: item.id }, function (data) {
            var usages = data.usages || [];
            if (!usages.length) {
                self.previewContent.innerHTML = '<div class="rng-preview-meta">' +
                    '<div class="rng-label">Usage: ' + esc(item.name) + '</div>' +
                    '<div class="rng-dim">Not used on any page.</div></div>';
                return;
            }
            self.usageMode = true;
            self.usageData = usages;
            self.usageCursor = 0;
            self.usageFileName = item.name;
            self.usageRender();
            self.showMsg('[USAGE] j/k:navigate  Enter:open page  q:exit');
        }, function (e) { self.previewContent.innerHTML = '<div class="rng-error">' + esc(e) + '</div>'; });
    };

    Ranger.prototype.usageRender = function () {
        var usages = this.usageData;
        var cur = this.usageCursor;
        var h = '<div class="rng-usage">';
        h += '<div class="rng-label">Usage: ' + esc(this.usageFileName) +
             ' <span class="rng-dim">(' + usages.length + ' page' + (usages.length !== 1 ? 's' : '') + ')</span></div>';
        h += '<div class="rng-usage-list">';
        for (var i = 0; i < usages.length; i++) {
            var u = usages[i];
            var cls = 'rng-usage-row' + (i === cur ? ' rng-usage-cursor' : '');
            h += '<div class="' + cls + '" data-usage-idx="' + i + '">';
            h += '<span class="rng-usage-icon">\u2192</span> ';
            h += '<span class="rng-usage-page">' + esc(u.title || u.page) + '</span>';
            if (u.title && u.title !== u.page) {
                h += '<div class="rng-usage-id">' + esc(u.page) + '</div>';
            }
            h += '</div>';
        }
        h += '</div>';
        h += '<div class="rng-dim" style="margin-top:6px">j/k:\u2191\u2193  Enter:open page  q:exit</div>';
        h += '</div>';
        this.previewContent.innerHTML = h;

        // Wire up click handlers
        var self = this;
        var rows = this.previewContent.querySelectorAll('.rng-usage-row');
        rows.forEach(function (row) {
            row.style.cursor = 'pointer';
            row.addEventListener('click', function () {
                var idx = parseInt(row.getAttribute('data-usage-idx'), 10);
                self.usageCursor = idx;
                self.usageOpenCurrent();
            });
        });

        var curRow = this.previewContent.querySelector('.rng-usage-cursor');
        this._scrollInPane3(curRow, 'nearest');
    };

    Ranger.prototype.usageRenderCursor = function () {
        var rows = this.previewContent.querySelectorAll('.rng-usage-row');
        for (var i = 0; i < rows.length; i++) {
            rows[i].classList.toggle('rng-usage-cursor', i === this.usageCursor);
        }
        var curRow = this.previewContent.querySelector('.rng-usage-cursor');
        this._scrollInPane3(curRow, 'nearest');
    };

    Ranger.prototype.usageMoveCursor = function (dir) {
        var nc = this.usageCursor + dir;
        if (nc < 0 || nc >= this.usageData.length) return;
        this.usageCursor = nc;
        this.usageRenderCursor();
    };

    Ranger.prototype.usageOpenCurrent = function () {
        var u = this.usageData[this.usageCursor];
        if (!u) return;
        // DokuWiki page IDs use colons — don't encode them
        var url = DOKU_BASE + 'doku.php?id=' + u.page.replace(/ /g, '_');
        window.open(url, '_blank');
    };

    Ranger.prototype.exitUsageMode = function () {
        this.usageMode = false;
        this.usageData = null;
        this.usageCursor = 0;
        this.usageFileName = '';
        this.updatePreview();
        this.showMsg('');
    };

    // ── Scrape ──
    Ranger.prototype.startScrape = function (url) {
        var self = this;
        this.previewContent.innerHTML = '<div class="rng-preview-loading">Scraping images\u2026</div>';
        this.showMsg('Scraping ' + url + '\u2026');

        // Reddit: fetch JSON from the browser (server gets 403)
        if (/reddit\.com\/r\/\w+\/comments\//i.test(url) || /redd\.it\//i.test(url)) {
            this._scrapeRedditClient(url);
            return;
        }

        // Everything else: server-side scrape
        Ajax.call('scrape', { url: url }, function (data) {
            self._handleScrapeResult(data);
        }, function (err) {
            self.previewContent.innerHTML = '<div class="rng-error">' + esc(err) + '</div>';
            self.showMsg('Scrape error: ' + err);
        });
    };

    /** Handle scrape result data (shared between server-side and client-side) */
    Ranger.prototype._handleScrapeResult = function (data) {
        var images = data.images || [];
        if (!images.length) {
            var noteText = data.notes ? '<div class="rng-dim" style="margin-top:6px;font-size:11px;white-space:pre-wrap">' + esc(data.notes) + '</div>' : '';
            this.previewContent.innerHTML = '<div class="rng-preview-meta"><div class="rng-label">Scrape</div>' +
                '<div class="rng-dim">No images found on that page.</div>' + noteText + '</div>';
            this.showMsg('No images found');
            return;
        }
        this.scrapeMode = true;
        this.scrapeData = images;
        this.scrapeCursor = 0;
        this.scrapeSelected = {};
        this.scrapeRender();
        this.showMsg('[SCRAPE] ' + images.length + ' images \u2014 Space:select  Enter:upload  q:exit');
    };

    /** Client-side Reddit scraper — fetches JSON directly from browser */
    Ranger.prototype._scrapeRedditClient = function (url) {
        var self = this;
        var cleanUrl = url.replace(/\?.*$/, '').replace(/\/$/, '');
        // Normalize to www.reddit.com
        cleanUrl = cleanUrl.replace(/^https?:\/\/(old|new|www)\.reddit\.com/i, 'https://www.reddit.com');
        var jsonUrl = cleanUrl + '.json?raw_json=1';

        this.showMsg('Fetching Reddit post (client-side)\u2026');

        fetch(jsonUrl, {
            headers: { 'Accept': 'application/json' }
        })
        .then(function (resp) {
            if (!resp.ok) throw new Error('HTTP ' + resp.status);
            return resp.json();
        })
        .then(function (data) {
            if (!Array.isArray(data) || !data[0] || !data[0].data || !data[0].data.children || !data[0].data.children[0]) {
                self._handleScrapeResult({ images: [], notes: 'Reddit JSON had unexpected structure' });
                return;
            }

            var post = data[0].data.children[0].data;
            var images = [];
            var seen = {};
            var imageExts = ['jpg', 'jpeg', 'png', 'gif', 'webp'];

            // Check crosspost
            if (!post.media_metadata && post.crosspost_parent_list && post.crosspost_parent_list.length) {
                var orig = post.crosspost_parent_list[0];
                if (orig.media_metadata) post = orig;
            }

            // 1. Gallery/carousel — media_metadata
            if (post.media_metadata) {
                var keys = Object.keys(post.media_metadata);
                keys.forEach(function (key) {
                    var meta = post.media_metadata[key];
                    if (!meta || !meta.s) return;
                    var src = meta.s.u || meta.s.gif || '';
                    if (!src || seen[src]) return;
                    seen[src] = true;
                    var pathParts = (src.split('?')[0] || '').split('/');
                    var fname = pathParts[pathParts.length - 1] || key;
                    var ext = (fname.split('.').pop() || 'jpg').toLowerCase();
                    if (imageExts.indexOf(ext) < 0) ext = 'jpg';
                    images.push({ src: src, name: key + '.' + ext, ext: ext });
                });
            }

            // 2. Order by gallery_data
            if (post.gallery_data && post.gallery_data.items && images.length) {
                var imageMap = {};
                images.forEach(function (img) {
                    var base = img.name.replace(/\.[^.]+$/, '');
                    imageMap[base] = img;
                });
                var ordered = [];
                post.gallery_data.items.forEach(function (item, i) {
                    var mid = item.media_id || '';
                    if (imageMap[mid]) {
                        var img = imageMap[mid];
                        var caption = item.caption || '';
                        if (caption) {
                            img.name = caption.substring(0, 50).replace(/[^\w\-]/g, '_') + '.' + img.ext;
                        } else {
                            img.name = ('0' + (i + 1)).slice(-2) + '_' + img.name;
                        }
                        ordered.push(img);
                    }
                });
                if (ordered.length) images = ordered;
            }

            // 3. Single image post
            if (!images.length) {
                var directUrl = post.url_overridden_by_dest || post.url || '';
                if (directUrl && /\.(jpg|jpeg|png|gif|webp)(\?|$)/i.test(directUrl)) {
                    var fname = directUrl.split('?')[0].split('/').pop() || 'image.jpg';
                    var ext = fname.split('.').pop().toLowerCase();
                    images.push({ src: directUrl, name: fname, ext: ext });
                } else if (directUrl && /i\.redd\.it/i.test(directUrl)) {
                    var fname = directUrl.split('?')[0].split('/').pop() || 'image';
                    if (fname.indexOf('.') < 0) fname += '.jpg';
                    images.push({ src: directUrl, name: fname, ext: 'jpg' });
                }
            }

            // 4. Preview fallback
            if (!images.length && post.preview && post.preview.images) {
                post.preview.images.forEach(function (pi, idx) {
                    var src = (pi.source && pi.source.u) || (pi.source && pi.source.url) || '';
                    if (!src || seen[src]) return;
                    seen[src] = true;
                    images.push({ src: src, name: 'preview_' + idx + '.jpg', ext: 'jpg' });
                });
            }

            self._handleScrapeResult({
                images: images,
                notes: 'Client-side Reddit scrape: post_hint=' + (post.post_hint || 'none') +
                       ', is_gallery=' + (post.is_gallery || false) +
                       ', media_metadata=' + (post.media_metadata ? Object.keys(post.media_metadata).length : 0)
            });
        })
        .catch(function (err) {
            // If client-side also fails, fall back to server-side
            self.showMsg('Client fetch failed (' + err.message + '), trying server\u2026');
            Ajax.call('scrape', { url: url }, function (data) {
                self._handleScrapeResult(data);
            }, function (serverErr) {
                self._handleScrapeResult({ images: [], notes: 'Client: ' + err.message + '; Server: ' + serverErr });
            });
        });
    };

    /** Scroll an element into view within pane3 only (avoids scrolling the whole page) */
    Ranger.prototype._scrollInPane3 = function (el, mode) {
        if (!el || !this.pane3) return;
        var pane = this.pane3;
        var elTop = el.offsetTop - pane.offsetTop;
        var elH = el.offsetHeight;
        if (mode === 'center') {
            pane.scrollTop = Math.max(0, elTop - (pane.clientHeight - elH) / 2);
        } else {
            // nearest
            if (elTop < pane.scrollTop) {
                pane.scrollTop = elTop;
            } else if (elTop + elH > pane.scrollTop + pane.clientHeight) {
                pane.scrollTop = elTop + elH - pane.clientHeight;
            }
        }
    };

    Ranger.prototype.scrapeRender = function () {
        var imgs = this.scrapeData;
        var cur = this.scrapeCursor;
        var sel = this.scrapeSelected;
        var selCount = Object.keys(sel).length;
        var h = '<div class="rng-scrape">';
        h += '<div class="rng-label">Scraped images <span class="rng-dim">(' + imgs.length + ' found' +
             (selCount > 0 ? ', ' + selCount + ' selected' : '') + ')</span></div>';
        h += '<div class="rng-scrape-list">';
        for (var i = 0; i < imgs.length; i++) {
            var img = imgs[i];
            var cls = 'rng-scrape-row';
            if (i === cur) cls += ' rng-scrape-cursor';
            if (sel[i]) cls += ' rng-scrape-selected';
            h += '<div class="' + cls + '" data-scrape-idx="' + i + '">';
            h += '<span class="rng-scrape-marker">' + (sel[i] ? '\u2713' : '\u00A0') + '</span>';
            h += '<span class="rng-scrape-name">' + esc(img.name) + '</span>';
            if (img.width && img.height) {
                h += '<span class="rng-scrape-dims">' + img.width + '\u00D7' + img.height + '</span>';
            }
            h += '</div>';
            if (i === cur && img.src) {
                h += '<div class="rng-scrape-preview"><img src="' + escAttr(img.src) + '" alt="" loading="lazy" /></div>';
            }
        }
        h += '</div>';
        h += '<div class="rng-dim" style="margin-top:6px">j/k:\u2191\u2193  Space:select  Ctrl+A:all  Enter:upload selected  q:exit</div>';
        h += '</div>';
        this.previewContent.innerHTML = h;

        // Click handlers
        var self = this;
        var rows = this.previewContent.querySelectorAll('.rng-scrape-row');
        rows.forEach(function (row) {
            row.style.cursor = 'pointer';
            row.addEventListener('click', function () {
                var idx = parseInt(row.getAttribute('data-scrape-idx'), 10);
                self.scrapeCursor = idx;
                self.scrapeToggleSelect();
            });
        });

        // Scroll within pane3 only (not the whole page)
        var curRow = this.previewContent.querySelector('.rng-scrape-cursor');
        var preview = this.previewContent.querySelector('.rng-scrape-preview');
        if (preview) {
            this._scrollInPane3(preview, 'nearest');
            this._scrollInPane3(curRow, 'nearest');
        } else {
            this._scrollInPane3(curRow, 'center');
        }
    };

    Ranger.prototype.scrapeRenderCursor = function () {
        // Full re-render since preview thumb depends on cursor position
        this.scrapeRender();
    };

    Ranger.prototype.scrapeMoveCursor = function (dir) {
        var nc = this.scrapeCursor + dir;
        if (nc < 0 || nc >= this.scrapeData.length) return;
        this.scrapeCursor = nc;
        this.scrapeRenderCursor();
    };

    Ranger.prototype.scrapeToggleSelect = function () {
        var idx = this.scrapeCursor;
        if (this.scrapeSelected[idx]) delete this.scrapeSelected[idx];
        else this.scrapeSelected[idx] = true;
        // Move cursor down
        if (this.scrapeCursor < this.scrapeData.length - 1) this.scrapeCursor++;
        this.scrapeRender();
        var selCount = Object.keys(this.scrapeSelected).length;
        this.showMsg('[SCRAPE] ' + selCount + ' of ' + this.scrapeData.length + ' selected');
    };

    Ranger.prototype.scrapeSelectAll = function () {
        for (var i = 0; i < this.scrapeData.length; i++) {
            this.scrapeSelected[i] = true;
        }
        this.scrapeRender();
        this.showMsg('[SCRAPE] All ' + this.scrapeData.length + ' selected');
    };

    Ranger.prototype.scrapeUploadSelected = function () {
        var sel = this.scrapeSelected;
        var indices = Object.keys(sel).map(Number);
        if (!indices.length) {
            this.showMsg('No images selected \u2014 press Space to select');
            return;
        }
        var urls = [];
        var self = this;
        indices.forEach(function (i) {
            if (self.scrapeData[i]) urls.push(self.scrapeData[i].src);
        });
        this.showMsg('Downloading & uploading ' + urls.length + ' images\u2026');
        this.showProgress('Downloading ' + urls.length + ' images from source\u2026', -1);
        // Use indeterminate style
        this.progressBar.classList.add('rng-progress-indeterminate');
        Ajax.call('scrape_upload', { urls: urls, ns: this.currentNs }, function (data) {
            self.hideProgress();
            self.progressBar.classList.remove('rng-progress-indeterminate');
            var results = data.results || [];
            var ok = results.filter(function (r) { return r.success; }).length;
            var failed = results.filter(function (r) { return !r.success; });
            // Collect uploaded IDs so they'll be pre-selected after reload
            var uploadedIds = results.filter(function (r) { return r.success && r.id; })
                                     .map(function (r) { return r.id; });
            self.exitScrapeMode();
            if (uploadedIds.length) {
                self._pendingSelectMulti = uploadedIds;
            }
            self.loadCurrent();
            if (failed.length) {
                self.showMsg(ok + ' uploaded, ' + failed.length + ' failed \u2014 press i to insert');
            } else {
                self.showMsg(ok + ' images uploaded \u2014 press i to insert');
            }
        }, function (err) { self.hideProgress(); self.progressBar.classList.remove('rng-progress-indeterminate'); self.showMsg('Upload error: ' + err); });
    };

    Ranger.prototype.exitScrapeMode = function () {
        this.scrapeMode = false;
        this.scrapeData = null;
        this.scrapeCursor = 0;
        this.scrapeSelected = {};
        this.updatePreview();
        this.showMsg('');
    };

    // ── Zip browsing ──
    Ranger.prototype._enterZip = function (item) {
        this.zipMode = true;
        this.zipMediaId = item.id;
        this.zipName = item.name;
        this.zipMtime = item.mtime || 0;
        this.zipPath = '';
        this.zipHistory = [];
        this._zipLoad('');
    };

    Ranger.prototype._zipNavigate = function (path) {
        this.zipHistory.push(this.zipPath);
        this.zipPath = path;
        this._zipLoad(path);
    };

    Ranger.prototype._zipGoUp = function () {
        if (this.zipHistory.length) {
            this.zipPath = this.zipHistory.pop();
            this._zipLoad(this.zipPath);
        } else {
            this._exitZip();
        }
    };

    Ranger.prototype._zipLoad = function (path) {
        var self = this;
        this.showMsg('[ZIP] ' + this.zipName + (path ? '/' + path : '') + ' \u2014 loading\u2026');
        Ajax.call('zip_list', { media: this.zipMediaId, path: path }, function (data) {
            self.items = [];
            self.cursor = 0;
            self.selected = {};

            // Add directories
            (data.dirs || []).forEach(function (d) {
                self.items.push({
                    type: 'dir',
                    id: d.path,
                    name: d.name,
                    mtime: self.zipMtime,
                    _zipEntry: true,
                    _zipPath: d.path,
                });
            });

            // Add files
            (data.files || []).forEach(function (f) {
                var zipFileUrl = DOKU_BASE + 'doku.php?do=mediaplus_zipfile'
                    + '&media=' + encodeURIComponent(self.zipMediaId)
                    + '&entry=' + encodeURIComponent(f.path);
                self.items.push({
                    type: 'file',
                    id: self.zipMediaId + ':' + f.path,
                    name: f.name,
                    ext: f.ext || '',
                    size: f.size || 0,
                    mtime: self.zipMtime,
                    isImage: f.isImage || false,
                    url: zipFileUrl,
                    _zipEntry: true,
                    _zipPath: f.path,
                    _zipIndex: f.index,
                    _zipMediaId: self.zipMediaId,
                });
            });

            self.renderPane2();
            self.updatePath();
            self.updateStatus();

            // Update preview
            var breadcrumb = self.zipName + (path ? '/' + path : '');
            self.previewContent.innerHTML = '<div class="rng-preview-meta">' +
                '<div class="rng-label">\uD83D\uDCE6\uFE0F ZIP: ' + esc(breadcrumb) + '</div>' +
                '<div class="rng-dim">' + data.dirs.length + ' folder(s), ' + data.files.length + ' file(s)</div>' +
                '<div class="rng-dim" style="margin-top:6px">Enter: open \u2022 h: back \u2022 Space: select \u2022 x: extract \u2022 D: download \u2022 q: exit</div>' +
                '</div>';

            self.showMsg('[ZIP] ' + breadcrumb + ' \u2014 ' + self.items.length + ' items');
        }, function (err) {
            self.showMsg('Zip error: ' + err);
            self._exitZip();
        });
    };

    Ranger.prototype._exitZip = function () {
        this.zipMode = false;
        this.zipMediaId = null;
        this.zipName = '';
        this.zipMtime = 0;
        this.zipPath = '';
        this.zipHistory = [];
        this.loadCurrent();
        this.updatePath();
        this.showMsg('');
    };

    Ranger.prototype._zipDownloadCurrent = function () {
        var item = this.items[this.cursor];
        if (!item || !item._zipPath || item.type === 'dir') { this.showMsg('Select a file to download'); return; }
        var url = DOKU_BASE + 'doku.php?do=mediaplus_zipfile'
            + '&media=' + encodeURIComponent(item._zipMediaId)
            + '&entry=' + encodeURIComponent(item._zipPath)
            + '&download=1';
        var a = document.createElement('a');
        a.href = url; a.download = item.name; a.style.display = 'none';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        this.showMsg('Downloading ' + item.name);
    };

    Ranger.prototype._zipExtractSelected = function () {
        var entries = [];
        var ids = Object.keys(this.selected);
        var self = this;

        if (ids.length > 0) {
            this.items.forEach(function (item) {
                if (ids.indexOf(item.id) >= 0 && item._zipPath && item.type === 'file') {
                    entries.push(item._zipPath);
                }
            });
        } else {
            var item = this.items[this.cursor];
            if (item && item._zipPath && item.type === 'file') {
                entries.push(item._zipPath);
            }
        }

        if (!entries.length) {
            this.showMsg('No files selected to extract');
            return;
        }

        this.showMsg('Extracting ' + entries.length + ' file(s)\u2026');
        Ajax.call('zip_extract', { media: this.zipMediaId, ns: this.currentNs, entries: entries }, function (data) {
            var results = data.results || [];
            var ok = results.filter(function (r) { return r.success; }).length;
            var failed = results.filter(function (r) { return !r.success; }).length;
            self.selected = {};

            if (failed) {
                self.showMsg(ok + ' extracted, ' + failed + ' failed');
            } else {
                self.showMsg(ok + ' file(s) extracted to ' + (self.currentNs || 'root'));
            }

            // Pre-select extracted files for insert
            var extractedIds = results.filter(function (r) { return r.success && r.id; })
                .map(function (r) { return r.id; });
            if (extractedIds.length > 1) self._pendingSelectMulti = extractedIds;
            else if (extractedIds.length === 1) self._pendingSelect = extractedIds[0];

            self._exitZip();
        }, function (err) { self.showMsg('Extract error: ' + err); });
    };

    Ranger.prototype.showRevisions = function () {
        var item = this.items[this.cursor];
        if (!item || item.type === 'dir') { this.showMsg('Select a file first'); return; }
        var self = this;
        this.previewContent.innerHTML = '<div class="rng-preview-loading">Loading revisions\u2026</div>';
        Ajax.call('revisions', { media: item.id }, function (data) {
            var revs = data.revisions || [];
            if (revs.length <= 1) {
                self.previewContent.innerHTML = '<div class="rng-revisions">' +
                    '<div class="rng-label">' + lang('rev_title', 'Revisions') + ': ' + esc(data.name) + '</div>' +
                    '<div class="rng-dim">' + lang('rev_none', 'No previous versions.') + '</div></div>';
                return;
            }

            // Enter revision browsing mode
            self.revMode = true;
            self.revData = revs;
            self.revMeta = { media: data.media, name: data.name, item: item };
            self.revCursor = 0;
            self.revRender();
            self.showMsg('[REVISIONS] j/k:navigate  Enter:view  cc:restore  dd:delete  q:exit');
        }, function (err) {
            self.previewContent.innerHTML = '<div class="rng-error">' + esc(err) + '</div>';
        });
    };

    Ranger.prototype.revRender = function () {
        var revs = this.revData;
        var meta = this.revMeta;
        var cur = this.revCursor;
        var h = '<div class="rng-revisions">';
        h += '<div class="rng-label">' + lang('rev_title', 'Revisions') + ': ' + esc(meta.name) +
             ' <span class="rng-dim">(' + revs.length + ')</span></div>';
        h += '<div class="rng-rev-list">';
        for (var i = 0; i < revs.length; i++) {
            var rev = revs[i];
            var dt = new Date(rev.date * 1000);
            var dateStr = dt.getFullYear() + '-' +
                String(dt.getMonth() + 1).padStart(2, '0') + '-' +
                String(dt.getDate()).padStart(2, '0') + ' ' +
                String(dt.getHours()).padStart(2, '0') + ':' +
                String(dt.getMinutes()).padStart(2, '0');
            var sizeStr = formatSize(rev.size);
            var cls = 'rng-rev-row';
            if (i === cur) cls += ' rng-rev-cursor';
            if (rev.current) cls += ' rng-rev-current';
            h += '<div class="' + cls + '" data-rev-idx="' + i + '">';
            h += '<div class="rng-rev-date">' + esc(dateStr) + '</div>';
            h += '<div class="rng-rev-info">';
            h += '<span class="rng-rev-size">' + esc(sizeStr) + '</span>';
            if (rev.current) {
                h += ' <span class="rng-rev-badge">' + lang('rev_current', 'current') + '</span>';
            }
            if (rev.user) {
                h += ' <span class="rng-rev-user">' + esc(rev.user) + '</span>';
            }
            h += '</div>';
            if (rev.sum) {
                h += '<div class="rng-rev-sum">' + esc(rev.sum) + '</div>';
            }
            if (rev.isImage && rev.thumbUrl) {
                h += '<div class="rng-rev-thumb"><img src="' + escAttr(rev.thumbUrl) + '" alt="" loading="lazy" /></div>';
            }
            h += '</div>';
        }
        h += '</div>';
        h += '<div class="rng-dim" style="margin-top:6px">j/k:\u2191\u2193  Enter:view  cc:restore  dd:delete  q:exit</div>';
        h += '</div>';
        this.previewContent.innerHTML = h;

        // Wire up click handlers
        var self = this;
        var rows = this.previewContent.querySelectorAll('.rng-rev-row');
        rows.forEach(function (row) {
            row.style.cursor = 'pointer';
            row.addEventListener('click', function () {
                var ridx = parseInt(row.getAttribute('data-rev-idx'), 10);
                self.revCursor = ridx;
                self.revOpenCurrent();
            });
        });

        // Scroll cursor into view
        var curRow = this.previewContent.querySelector('.rng-rev-cursor');
        this._scrollInPane3(curRow, 'nearest');
    };

    Ranger.prototype.revRenderCursor = function () {
        // Update just the cursor highlight without full re-render
        var rows = this.previewContent.querySelectorAll('.rng-rev-row');
        for (var i = 0; i < rows.length; i++) {
            rows[i].classList.toggle('rng-rev-cursor', i === this.revCursor);
        }
        var curRow = this.previewContent.querySelector('.rng-rev-cursor');
        this._scrollInPane3(curRow, 'nearest');
    };

    Ranger.prototype.revMoveCursor = function (dir) {
        var nc = this.revCursor + dir;
        if (nc < 0 || nc >= this.revData.length) return;
        this.revCursor = nc;
        this.revRenderCursor();
    };

    Ranger.prototype.revOpenCurrent = function () {
        var rev = this.revData[this.revCursor];
        if (!rev) return;
        var meta = this.revMeta;
        var viewItem = {
            id: meta.media + (rev.rev ? '@' + rev.rev : ''),
            name: meta.name + (rev.current ? '' : ' (rev ' + rev.rev + ')'),
            url: rev.url,
            isImage: rev.isImage,
            size: rev.size,
            mtime: rev.date,
            type: 'file',
            mime: meta.item.mime || meta.item.ext,
            ext: meta.item.ext
        };
        var self = this;
        this.viewerOpen = true;
        var viewer = new FileViewer([viewItem], 0, null, function () {
            self.viewerOpen = false;
        });
        viewer.open();
    };

    Ranger.prototype.exitRevMode = function () {
        this.revMode = false;
        this.revData = null;
        this.revMeta = null;
        this.revCursor = 0;
        this.revKeyBuffer = '';
        this.updatePreview();
        this.showMsg('');
    };

    Ranger.prototype.revDeleteCurrent = function () {
        var rev = this.revData[this.revCursor];
        if (!rev) return;
        if (rev.current) {
            this.showMsg('Cannot delete the current version');
            return;
        }
        var self = this;
        var meta = this.revMeta;
        this.showPrompt('Delete revision ' + rev.rev + '? (y/n): ', '', function (v) {
            if (v.toLowerCase() !== 'y') return;
            Ajax.call('del_revision', { media: meta.media, rev: rev.rev }, function () {
                // Remove from local data and re-render
                self.revData.splice(self.revCursor, 1);
                if (self.revCursor >= self.revData.length) {
                    self.revCursor = Math.max(0, self.revData.length - 1);
                }
                if (self.revData.length <= 1) {
                    self.exitRevMode();
                    self.showMsg('Revision deleted \u2014 no more old versions');
                } else {
                    self.revRender();
                    self.showMsg('Revision deleted');
                }
            }, function (err) { self.showMsg('Error: ' + err); });
        });
    };

    Ranger.prototype.revRestoreCurrent = function () {
        var rev = this.revData[this.revCursor];
        if (!rev) return;
        if (rev.current) {
            this.showMsg('Already the current version');
            return;
        }
        var self = this;
        var meta = this.revMeta;
        this.showPrompt('Restore revision ' + rev.rev + ' as current? (y/n): ', '', function (v) {
            if (v.toLowerCase() !== 'y') return;
            Ajax.call('restore_revision', { media: meta.media, rev: rev.rev }, function () {
                self.exitRevMode();
                self.loadCurrent();
                self.showMsg('Revision restored as current version');
            }, function (err) { self.showMsg('Error: ' + err); });
        });
    };
    Ranger.prototype.openEditor = function () {
        var item = this.items[this.cursor];
        if (!item || !item.isImage) { this.showMsg('Not an image'); return; }
        var self = this;
        this.viewerOpen = true;
        var viewer = new FileViewer([item], 0, function () {
            self.loadCurrent();
        }, function () {
            self.viewerOpen = false;
        });
        viewer.open();
        viewer.enterEditMode();
    };

    // ── Sort/filter ──
    Ranger.prototype.cycleSort = function () {
        var f = ['name','date','size'], i = f.indexOf(this.sortField);
        this.sortField = f[(i+1)%f.length]; this.showMsg('Sort: ' + this.sortField); this.loadCurrent();
    };
    Ranger.prototype.cycleOrder = function () {
        this.sortOrder = this.sortOrder === 'asc' ? 'desc' : 'asc'; this.showMsg('Order: ' + this.sortOrder); this.loadCurrent();
    };
    Ranger.prototype.cycleFilter = function () {
        var f = ['','images','documents','media','archives'], i = f.indexOf(this.filterType);
        this.filterType = f[(i+1)%f.length]; this.showMsg('Filter: ' + (this.filterType||'all')); this.loadCurrent();
    };
    Ranger.prototype.togglePreview = function () {
        this.showPreview = !this.showPreview;
        this.pane3.style.display = this.showPreview ? '' : 'none';
        this.showMsg('Preview: ' + (this.showPreview ? 'on' : 'off'));
    };

    Ranger.prototype.toggleKeepOpen = function () {
        this.keepOpen = !this.keepOpen;
        this.showMsg('Keep open: ' + (this.keepOpen ? 'ON' : 'off'));
        this.updateStatus();
    };

    Ranger.prototype.batchInsert = function () {
        if (!this.insertCallback) {
            this.showMsg('No editor context — use i for single insert');
            return;
        }
        // Gather all selected file items (skip dirs)
        var selIds = Object.keys(this.selected);
        var files = [];
        var self = this;
        if (selIds.length > 0) {
            this.items.forEach(function (item) {
                if (selIds.indexOf(item.id) >= 0 && item.type !== 'dir') files.push(item);
            });
        }
        if (!files.length) {
            // Nothing selected — fall back to current item
            var item = this.items[this.cursor];
            if (!item || item.type === 'dir') { this.showMsg('Select files to batch-insert'); return; }
            files = [item];
        }

        // Show insert dialog for the first file — options apply to all
        this.viewerOpen = true;
        var dlg = new InsertDialog(files[0], function (firstSyntax) {
            // Capture the dialog's options
            var opts = {
                align: dlg.align,
                sizeIdx: dlg.sizeIdx,
                customW: dlg.customW,
                customH: dlg.customH,
                linkIdx: dlg.linkIdx,
                boxWrap: dlg.boxWrap
            };

            // Build syntax for every file using same options
            var allSyntax = files.map(function (f) {
                return self._buildSyntaxForFile(f, opts);
            });

            self.viewerOpen = false;
            self.insertCallback(allSyntax.join('\n'));
            self.selected = {};
            self.renderPane2(); self.updateStatus();
            self.showMsg(files.length + ' files inserted');
            if (!self.keepOpen && self.isPopup) { self.close(); }
            else { self.container.focus(); }
        }, function () {
            self.viewerOpen = false;
            self.container.focus();
        });
        dlg.open();
    };

    /** Build DokuWiki media syntax for a file using given insert options */
    Ranger.prototype._buildSyntaxForFile = function (file, opts) {
        var id = file.id;
        if (id.charAt(0) !== ':') id = ':' + id;
        var params = [];

        if (opts.sizeIdx >= 1 && opts.sizeIdx <= 3) {
            params.push(['200', '400', '600'][opts.sizeIdx - 1]);
        } else if (opts.sizeIdx === 4) {
            var w = parseInt(opts.customW) || 0;
            var h = parseInt(opts.customH) || 0;
            if (w > 0 && h > 0) params.push(w + 'x' + h);
            else if (w > 0) params.push(String(w));
        }

        if (opts.linkIdx === 1) params.push('direct');
        else if (opts.linkIdx === 2) params.push('nolink');
        else if (opts.linkIdx === 3) params.push('linkonly');

        var inner = id;
        if (params.length) inner += '?' + params.join('&');

        var pre = '', post = '';
        if (opts.align === 1) post = ' ';
        else if (opts.align === 2) { pre = ' '; post = ' '; }
        else if (opts.align === 3) pre = ' ';

        var syntax = '{{' + pre + inner + post + '}}';
        if (opts.boxWrap === 1) syntax = '[' + syntax + ']';
        return syntax;
    };

    Ranger.prototype.openExternalEditor = function () {
        var tpl = getConf('externalEditor');
        if (!tpl) { this.showMsg('No external editor configured'); return; }
        var item = this.items[this.cursor];
        if (!item || item.type === 'dir') { this.showMsg('No file selected'); return; }
        var self = this;
        this.showMsg('Requesting download token\u2026');
        Ajax.call('dl_token', { media: item.id }, function (data) {
            var fileUrl = data.url;
            // Append upload URL after pipe separator if available
            if (data.uploadUrl) {
                fileUrl += '|' + data.uploadUrl;
            }
            var uri = tpl.replace(/\{url\}/g, encodeURIComponent(fileUrl))
                         .replace(/\{url:raw\}/g, fileUrl);
            window.open(uri, '_blank');
            self.showMsg('Opening in external editor\u2026');
        }, function (err) { self.showMsg('Token error: ' + err); });
    };

    Ranger.prototype.downloadSelected = function () {
        var selIds = Object.keys(this.selected);
        // Nothing selected — download the file under cursor
        if (!selIds.length) {
            var item = this.items[this.cursor];
            if (!item || item.type === 'dir') { this.showMsg('Select files to download'); return; }
            var a = document.createElement('a'); a.href = item.url; a.download = item.name; a.click();
            this.showMsg('Downloading ' + item.name);
            return;
        }
        // Single file selected — direct download
        if (selIds.length === 1) {
            var single = null;
            for (var i = 0; i < this.items.length; i++) {
                if (this.items[i].id === selIds[0] && this.items[i].type !== 'dir') {
                    single = this.items[i]; break;
                }
            }
            if (single) {
                var a2 = document.createElement('a'); a2.href = single.url; a2.download = single.name; a2.click();
                this.showMsg('Downloading ' + single.name);
                return;
            }
        }
        // Multiple selected — request a batch zip
        var self = this;
        this.showMsg('Preparing zip (' + selIds.length + ' items)\u2026');
        Ajax.call('batch_dl_token', { ids: selIds }, function (data) {
            if (data.url) {
                window.location.href = data.url;
                self.showMsg('Downloading zip (' + selIds.length + ' items)');
            }
        }, function (err) { self.showMsg('Error: ' + err); });
    };

    // ── Prompts ──
    Ranger.prototype.showPrompt = function (prefix, def, cb) {
        this.cmdLine.style.display = 'flex'; this.cmdPrefix.textContent = prefix;
        this.cmdInput.value = def || ''; this.cmdInput.oninput = null; // clear any leftover fuzzy filter handler
        this.cmdInput.focus(); this.cmdInput.select();
        var self = this;
        this.cmdInput.onkeydown = function (e) {
            if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); var v = self.cmdInput.value; self.exitCmd(); cb(v); }
            else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); self.exitCmd(); }
        };
    };
    Ranger.prototype.showConfirm = function (msg, cb) {
        this.showPrompt(msg, '', function (v) { if (v.toLowerCase() === 'y') cb(); });
    };

    // ── Help ──
    Ranger.prototype.showHelp = function () {
        if (this.helpOpen) { this.closeHelp(); return; }
        this.helpOpen = true;
        var h = [
            '<div class="rng-help">',
            '<div class="rng-help-title">MediaPlus v2.22.1 \u2500 Keybindings</div>',
            '<table class="rng-help-table">',
            '<tr><td class="rng-help-key">j/k</td><td>Move down/up</td></tr>',
            '<tr><td class="rng-help-key">h</td><td>Parent directory</td></tr>',
            '<tr><td class="rng-help-key">l/Enter</td><td>Enter dir / open file / insert</td></tr>',
            '<tr><td class="rng-help-key">gg / G</td><td>Jump to first / last</td></tr>',
            '<tr><td class="rng-help-key">PgUp / PgDn</td><td>Jump by ~25% of list</td></tr>',
            '<tr><td class="rng-help-key">Home / End</td><td>Jump to first / last</td></tr>',
            '<tr><td class="rng-help-key">/</td><td>Fuzzy filter (live, narrows as you type)</td></tr>',
            '<tr><td class="rng-help-key">n / N</td><td>Cycle through filtered results</td></tr>',
            '<tr><td class="rng-help-key">Backspace</td><td>Remove last filter char</td></tr>',
            '<tr><td class="rng-help-key">Escape</td><td>Clear filter (or close if none)</td></tr>',
            '<tr><td class="rng-help-key">Space</td><td>Toggle select + move down</td></tr>',
            '<tr><td class="rng-help-key">V</td><td>Visual (range) select</td></tr>',
            '<tr><td class="rng-help-key">dd</td><td>Delete current / selected</td></tr>',
            '<tr><td class="rng-help-key">yy</td><td>Cut file(s) for moving (navigate, then pp to paste)</td></tr>',
            '<tr><td class="rng-help-key">pp</td><td>Paste (move) cut files to current folder</td></tr>',
            '<tr><td class="rng-help-key">r</td><td>Rename (prompts to update page references)</td></tr>',
            '<tr><td class="rng-help-key">a</td><td>Create folder</td></tr>',
            '<tr><td class="rng-help-key">u</td><td>Upload files</td></tr>',
            '<tr><td class="rng-help-key">o / O</td><td>Cycle sort / order</td></tr>',
            '<tr><td class="rng-help-key">f</td><td>Cycle type filter</td></tr>',
            '<tr><td class="rng-help-key">i</td><td>Insert file into page (with options dialog)</td></tr>',
            '<tr><td class="rng-help-key">I (shift)</td><td>Batch insert all selected files (one dialog, same options)</td></tr>',
            '<tr><td class="rng-help-key">K (shift)</td><td>Toggle keep-open after insert (off by default)</td></tr>',
            '<tr><td class="rng-help-key">L (shift)</td><td>Message log (recent status messages)</td></tr>',
            '<tr><td class="rng-help-key">E (shift)</td><td>Open in external editor (if configured)</td></tr>',
            '<tr><td class="rng-help-key">A (shift)</td><td>File revisions (j/k:nav, Enter:view, cc:restore, dd:delete)</td></tr>',
            '<tr><td class="rng-help-key">U (shift)</td><td>Page usage (j/k:nav, Enter:open page)</td></tr>',
            '<tr><td class="rng-help-key">D (shift)</td><td>Download file (or zip of selected files)</td></tr>',
            '<tr><td class="rng-help-key">S (shift)</td><td>Scrape images from URL (Space:select, Enter:upload)</td></tr>',
            '<tr><td class="rng-help-key">:</td><td>Command mode</td></tr>',
            '<tr><td class="rng-help-key">T</td><td>Cycle theme (Tokyo / Matrix / Purple / atari911)</td></tr>',
            '<tr><td class="rng-help-key">q / Esc</td><td>Clear filter → clear selection → cancel cut → close (popup)</td></tr>',
            '<tr><td class="rng-help-key">Ctrl+A</td><td>Select all items in current folder</td></tr>',
            '</table>',
            '<div class="rng-help-title" style="margin-top:8px">Commands</div>',
            '<table class="rng-help-table">',
            '<tr><td class="rng-help-key">:cd ns</td><td>Navigate to namespace</td></tr>',
            '<tr><td class="rng-help-key">:mkdir name</td><td>Create folder</td></tr>',
            '<tr><td class="rng-help-key">:rm</td><td>Delete current</td></tr>',
            '<tr><td class="rng-help-key">:mv name</td><td>Rename current</td></tr>',
            '<tr><td class="rng-help-key">:sort field</td><td>name / date / size</td></tr>',
            '<tr><td class="rng-help-key">:filter type</td><td>images / documents / media / archives</td></tr>',
            '<tr><td class="rng-help-key">:usage</td><td>Show file usage</td></tr>',
            '<tr><td class="rng-help-key">:revisions</td><td>Show revision history (alias: :revs, :archive)</td></tr>',
            '<tr><td class="rng-help-key">:edit</td><td>Image editor</td></tr>',
            '<tr><td class="rng-help-key">:scrape url</td><td>Scrape images from a web page</td></tr>',
            '<tr><td class="rng-help-key">:settings</td><td>Server info, upload limits, plugin config</td></tr>',
            '<tr><td class="rng-help-key">:zip</td><td>Browse zip file at cursor</td></tr>',
            '<tr><td class="rng-help-key">x</td><td>(in zip mode) Extract selected files to current namespace</td></tr>',
            '<tr><td class="rng-help-key">D</td><td>(in zip mode) Download file at cursor</td></tr>',
            '<tr><td class="rng-help-key">:theme [name]</td><td>tokyo / matrix / purple / atari911</td></tr>',
            '<tr><td class="rng-help-key">:preview</td><td>Toggle preview pane</td></tr>',
            '</table>',
            '<div class="rng-dim" style="margin-top:8px">j/k to scroll \u2022 h/\u2190/?/q to close</div>',
            '</div>'
        ];
        this.previewContent.innerHTML = h.join('\n');
        this.pane3.scrollTop = 0;
    };

    Ranger.prototype.closeHelp = function () {
        this.helpOpen = false;
        this.updatePreview();
    };

    // ── Log viewer ──
    Ranger.prototype.showLog = function () {
        if (this.logOpen) { this.closeLog(); return; }
        this.logOpen = true;
        var h = '<div class="rng-help">';
        h += '<div class="rng-help-title">Message Log</div>';
        if (!this.msgLog.length) {
            h += '<div class="rng-dim">No messages yet.</div>';
        } else {
            h += '<div class="rng-log-list">';
            for (var i = this.msgLog.length - 1; i >= 0; i--) {
                var entry = this.msgLog[i];
                h += '<div class="rng-log-entry"><span class="rng-log-time">' + esc(entry.time) + '</span> ' + esc(entry.msg) + '</div>';
            }
            h += '</div>';
        }
        h += '<div class="rng-dim" style="margin-top:8px">j/k to scroll \u2022 L/q/Escape to close</div>';
        h += '</div>';
        this.previewContent.innerHTML = h;
        this.pane3.scrollTop = 0;
    };

    Ranger.prototype.closeLog = function () {
        this.logOpen = false;
        this.updatePreview();
    };

    // ── Settings ──
    Ranger.prototype.showSettings = function () {
        if (this.settingsOpen) { this.closeSettings(); return; }
        this.settingsOpen = true;
        this.previewContent.innerHTML = '<div class="rng-preview-loading">Loading server info\u2026</div>';
        var self = this;

        Ajax.call('server_info', {}, function (data) {
            if (!self.settingsOpen) return;
            var p = data.php || {};
            var d = data.dokuwiki || {};
            var pl = data.plugin || {};
            var dk = data.disk || {};

            var h = '<div class="rng-help">';
            h += '<div class="rng-help-title">Settings & Server Info</div>';

            // Upload limits
            h += '<div class="rng-settings-section">Upload Limits</div>';
            h += '<table class="rng-settings-table">';
            h += '<tr><td class="rng-settings-key">Effective max upload</td><td class="rng-settings-val rng-settings-highlight">' + formatSize(pl.effective_max || 0) + '</td></tr>';
            h += '<tr><td class="rng-settings-key">PHP upload_max_filesize</td><td class="rng-settings-val">' + esc(p.upload_max_filesize || '?') + ' (' + formatSize(p.upload_max_bytes || 0) + ')</td></tr>';
            h += '<tr><td class="rng-settings-key">PHP post_max_size</td><td class="rng-settings-val">' + esc(p.post_max_size || '?') + ' (' + formatSize(p.post_max_bytes || 0) + ')</td></tr>';
            if (pl.upload_maxsize) {
                h += '<tr><td class="rng-settings-key">Plugin upload_maxsize</td><td class="rng-settings-val">' + formatSize(pl.upload_maxsize) + '</td></tr>';
            }
            h += '<tr><td class="rng-settings-key">PHP max_execution_time</td><td class="rng-settings-val">' + (p.max_execution_time || 0) + 's</td></tr>';
            h += '<tr><td class="rng-settings-key">PHP max_input_time</td><td class="rng-settings-val">' + (p.max_input_time || 0) + 's</td></tr>';
            h += '<tr><td class="rng-settings-key">PHP memory_limit</td><td class="rng-settings-val">' + esc(p.memory_limit || '?') + '</td></tr>';
            h += '</table>';

            // Disk
            if (dk.total) {
                h += '<div class="rng-settings-section">Storage</div>';
                h += '<table class="rng-settings-table">';
                h += '<tr><td class="rng-settings-key">Disk free</td><td class="rng-settings-val">' + formatSize(dk.free || 0) + '</td></tr>';
                h += '<tr><td class="rng-settings-key">Disk total</td><td class="rng-settings-val">' + formatSize(dk.total || 0) + '</td></tr>';
                if (dk.total > 0 && dk.free !== null) {
                    var usedPct = Math.round((1 - dk.free / dk.total) * 100);
                    h += '<tr><td class="rng-settings-key">Used</td><td class="rng-settings-val">' + usedPct + '%</td></tr>';
                }
                h += '</table>';
            }

            // Plugin settings
            h += '<div class="rng-settings-section">Plugin Settings</div>';
            h += '<table class="rng-settings-table">';
            h += '<tr><td class="rng-settings-key">Theme</td><td class="rng-settings-val">' + esc(pl.default_theme || 'tokyo') + '</td></tr>';
            h += '<tr><td class="rng-settings-key">External editor</td><td class="rng-settings-val">' + esc(pl.external_editor || '(not set)') + '</td></tr>';
            h += '<tr><td class="rng-settings-key">Built-in editor</td><td class="rng-settings-val">' + (pl.enable_editor ? 'on' : 'off') + '</td></tr>';
            h += '<tr><td class="rng-settings-key">Usage search</td><td class="rng-settings-val">' + (pl.enable_usage ? 'on' : 'off') + '</td></tr>';
            h += '<tr><td class="rng-settings-key">Batch operations</td><td class="rng-settings-val">' + (pl.enable_batch ? 'on' : 'off') + '</td></tr>';
            h += '</table>';

            // Server info
            h += '<div class="rng-settings-section">Server</div>';
            h += '<table class="rng-settings-table">';
            h += '<tr><td class="rng-settings-key">PHP</td><td class="rng-settings-val">' + esc(p.php_version || '?') + '</td></tr>';
            h += '<tr><td class="rng-settings-key">DokuWiki</td><td class="rng-settings-val">' + esc(d.version || '?') + '</td></tr>';
            h += '<tr><td class="rng-settings-key">cURL</td><td class="rng-settings-val">' + (p.curl_available ? '\u2714 available' : '\u2718 not available') + '</td></tr>';
            h += '<tr><td class="rng-settings-key">allow_url_fopen</td><td class="rng-settings-val">' + (p.allow_url_fopen ? '\u2714 on' : '\u2718 off') + '</td></tr>';
            h += '</table>';

            // Admin link
            if (data.isAdmin && data.adminUrl) {
                h += '<div style="margin-top:10px"><a href="' + escAttr(data.adminUrl) + '" target="_blank" style="color:var(--rng-accent);text-decoration:underline">\u2699 Open Admin Config</a></div>';
            }

            // Tips
            h += '<div class="rng-settings-section">Upload Tips</div>';
            h += '<div class="rng-dim" style="font-size:11px;line-height:1.6">';
            h += 'To increase upload limits, edit <code>php.ini</code>:<br>';
            h += '<code>upload_max_filesize = 2G</code><br>';
            h += '<code>post_max_size = 2G</code><br>';
            h += '<code>max_execution_time = 600</code><br>';
            if (p.php_version) {
                h += 'If using nginx: <code>client_max_body_size 2G;</code>';
            }
            h += '</div>';

            h += '<div class="rng-dim" style="margin-top:8px">j/k to scroll \u2022 q/Escape to close</div>';
            h += '</div>';

            self.previewContent.innerHTML = h;
            self.pane3.scrollTop = 0;
        }, function (err) {
            self.previewContent.innerHTML = '<div class="rng-error">' + esc(err) + '</div>';
        });
    };

    Ranger.prototype.closeSettings = function () {
        this.settingsOpen = false;
        this.updatePreview();
    };

    // ── Upload progress ──
    Ranger.prototype.showProgress = function (text, pct) {
        this.progressWrap.style.display = '';
        if (pct >= 0) {
            this.progressBar.style.width = Math.min(100, Math.max(0, pct)) + '%';
        }
        this.progressText.textContent = text;
        if (!this._uploading) {
            this._uploading = true;
            var self = this;
            this._beforeUnload = function (e) {
                if (self._uploading) { e.preventDefault(); e.returnValue = ''; return ''; }
            };
            window.addEventListener('beforeunload', this._beforeUnload);
        }
    };

    Ranger.prototype.hideProgress = function () {
        this.progressWrap.style.display = 'none';
        this.progressBar.style.width = '0%';
        this.progressBar.classList.remove('rng-progress-stall', 'rng-progress-indeterminate');
        this.progressText.textContent = '';
        this._uploading = false;
        if (this._beforeUnload) {
            window.removeEventListener('beforeunload', this._beforeUnload);
            this._beforeUnload = null;
        }
    };

    // ── Drag & drop ──
    Ranger.prototype.setupDragDrop = function () {
        var self = this, ctr = 0;
        this.pane2.addEventListener('dragenter', function (e) { e.preventDefault(); ctr++; self.pane2.classList.add('rng-dragover'); });
        this.pane2.addEventListener('dragleave', function (e) { e.preventDefault(); ctr--; if (ctr <= 0) { ctr = 0; self.pane2.classList.remove('rng-dragover'); } });
        this.pane2.addEventListener('dragover', function (e) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
        this.pane2.addEventListener('drop', function (e) { e.preventDefault(); ctr = 0; self.pane2.classList.remove('rng-dragover'); if (e.dataTransfer.files.length) self.uploadFiles(e.dataTransfer.files); });
    };

    // ── Close ──
    Ranger.prototype.close = function () {
        // In full-page mode, there's nothing to close — just blur focus
        if (!this.isPopup) {
            this.container.blur();
            return;
        }
        this.destroyed = true;
        if (this._onKey) document.removeEventListener('keydown', this._onKey);
        if (this.overlay) { this.overlay.remove(); document.body.classList.remove('rng-noscroll'); }
    };
    Ranger.prototype.openPopup = function () {
        this.isPopup = true;
        var self = this;
        this.overlay = el('div', { className: 'rng-overlay' });
        // Click on overlay background refocuses the manager
        this.overlay.addEventListener('click', function () {
            if (self.container && document.activeElement !== self.cmdInput) {
                self.container.focus();
            }
        });
        var wrap = el('div', { className: 'rng-popup-wrap' });
        this.overlay.appendChild(wrap);
        document.body.appendChild(this.overlay);
        document.body.classList.add('rng-noscroll');
        this.mount(wrap);
    };

    // ════════════════════════════════════════════════════════════════
    //  UPLOAD QUEUE — IndexedDB-backed persistent upload manager
    // ════════════════════════════════════════════════════════════════

    var UploadDB = {
        _db: null,
        DB_NAME: 'mediaplus_uploads',
        STORE: 'queue',
        VERSION: 1,

        open: function (cb) {
            if (this._db) { cb(this._db); return; }
            var self = this;
            var req = indexedDB.open(this.DB_NAME, this.VERSION);
            req.onupgradeneeded = function (e) {
                var db = e.target.result;
                if (!db.objectStoreNames.contains(self.STORE)) {
                    db.createObjectStore(self.STORE, { keyPath: 'id', autoIncrement: true });
                }
            };
            req.onsuccess = function (e) { self._db = e.target.result; cb(self._db); };
            req.onerror = function () { cb(null); };
        },

        addFiles: function (ns, files, batchId, cb) {
            this.open(function (db) {
                if (!db) { cb([]); return; }
                var tx = db.transaction('queue', 'readwrite');
                var store = tx.objectStore('queue');
                var ids = [];
                var remaining = files.length;
                files.forEach(function (file) {
                    var record = {
                        batchId: batchId,
                        ns: ns,
                        name: file.name,
                        size: file.size,
                        blob: file,
                        status: 'pending',
                        error: null,
                        uploadedId: null,
                        uploadId: Date.now().toString(36) + Math.random().toString(36).substring(2, 8),
                        chunkOffset: 0,
                        addedAt: Date.now()
                    };
                    var req = store.add(record);
                    req.onsuccess = function (e) { ids.push(e.target.result); remaining--; if (remaining <= 0) cb(ids); };
                    req.onerror = function () { remaining--; if (remaining <= 0) cb(ids); };
                });
            });
        },

        getAll: function (cb) {
            this.open(function (db) {
                if (!db) { cb([]); return; }
                var tx = db.transaction('queue', 'readonly');
                var req = tx.objectStore('queue').getAll();
                req.onsuccess = function () { cb(req.result || []); };
                req.onerror = function () { cb([]); };
            });
        },

        getPending: function (cb) {
            this.getAll(function (records) {
                cb(records.filter(function (r) { return r.status === 'pending' || r.status === 'uploading' || r.status === 'paused'; }));
            });
        },

        update: function (id, fields, cb) {
            this.open(function (db) {
                if (!db) { if (cb) cb(); return; }
                var tx = db.transaction('queue', 'readwrite');
                var store = tx.objectStore('queue');
                var req = store.get(id);
                req.onsuccess = function () {
                    var rec = req.result;
                    if (!rec) { if (cb) cb(); return; }
                    Object.keys(fields).forEach(function (k) { rec[k] = fields[k]; });
                    store.put(rec);
                    if (cb) tx.oncomplete = function () { cb(); };
                };
                req.onerror = function () { if (cb) cb(); };
            });
        },

        remove: function (id, cb) {
            this.open(function (db) {
                if (!db) { if (cb) cb(); return; }
                var tx = db.transaction('queue', 'readwrite');
                tx.objectStore('queue').delete(id);
                if (cb) tx.oncomplete = function () { cb(); };
            });
        },

        clearDone: function (cb) {
            this.getAll(function (records) {
                var toRemove = records.filter(function (r) { return r.status === 'done' || r.status === 'error'; });
                if (!toRemove.length) { if (cb) cb(); return; }
                UploadDB.open(function (db) {
                    if (!db) { if (cb) cb(); return; }
                    var tx = db.transaction('queue', 'readwrite');
                    var store = tx.objectStore('queue');
                    toRemove.forEach(function (r) { store.delete(r.id); });
                    if (cb) tx.oncomplete = function () { cb(); };
                });
            });
        },

        clearAll: function (cb) {
            this.open(function (db) {
                if (!db) { if (cb) cb(); return; }
                var tx = db.transaction('queue', 'readwrite');
                tx.objectStore('queue').clear();
                if (cb) tx.oncomplete = function () { cb(); };
            });
        }
    };

    // ════════════════════════════════════════════════════════════════
    //  UPLOAD PANEL — floating detached upload manager with IDB persistence
    // ════════════════════════════════════════════════════════════════

    var activeUploadPanel = null;
    var CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB chunks

    // File statuses: pending | paused | uploading | done | error
    function UploadPanel(records, onComplete) {
        this.records = records;
        this.onCompleteCallbacks = [onComplete];
        this.results = [];
        this.totalBytes = 0;
        this.startTime = 0;
        this.lastProgressTime = 0;
        this.speedSamples = [];
        this.stallTimer = null;
        this.minimized = false;
        this._beforeUnload = null;
        this.panel = null;
        this.globalPaused = false;
        this._busy = false; // true while a chunk XHR is in flight
        this._currentXhr = null;
        this._activeIdx = -1;

        for (var i = 0; i < this.records.length; i++) {
            // Ensure each record has chunking fields
            if (!this.records[i].uploadId) this.records[i].uploadId = this._genId();
            if (!this.records[i].chunkOffset) this.records[i].chunkOffset = 0;
            this.totalBytes += this.records[i].size;
        }
    }

    UploadPanel.prototype._genId = function () {
        return Date.now().toString(36) + Math.random().toString(36).substring(2, 8);
    };

    UploadPanel.prototype._doneBytes = function () {
        var b = 0;
        for (var i = 0; i < this.records.length; i++) {
            if (this.records[i].status === 'done') b += this.records[i].size;
        }
        return b;
    };

    UploadPanel.prototype._uploadedBytes = function () {
        // Bytes actually sent (done files + current offsets of in-progress/paused)
        var b = 0;
        for (var i = 0; i < this.records.length; i++) {
            var r = this.records[i];
            if (r.status === 'done') b += r.size;
            else if (r.status === 'uploading' || r.status === 'paused') b += (r.chunkOffset || 0);
        }
        return b;
    };

    UploadPanel.prototype._effectiveTotal = function () {
        var b = 0;
        for (var i = 0; i < this.records.length; i++) {
            if (this.records[i].status !== 'error') b += this.records[i].size;
        }
        return b || 1;
    };

    UploadPanel.prototype._nextPendingIdx = function () {
        for (var i = 0; i < this.records.length; i++) {
            if (this.records[i].status === 'pending') return i;
        }
        return -1;
    };

    UploadPanel.prototype._isFinished = function () {
        for (var i = 0; i < this.records.length; i++) {
            var s = this.records[i].status;
            if (s === 'pending' || s === 'uploading' || s === 'paused') return false;
        }
        return true;
    };

    UploadPanel.prototype.start = function () {
        activeUploadPanel = this;
        this.startTime = Date.now();
        this.lastProgressTime = Date.now();
        this._buildUI();
        this._protect();
        this._advance();
    };

    UploadPanel.prototype.addRecords = function (newRecords, onComplete) {
        if (onComplete) this.onCompleteCallbacks.push(onComplete);
        var self = this;
        var wasFinished = this._isFinished();

        newRecords.forEach(function (rec) {
            if (!rec.uploadId) rec.uploadId = self._genId();
            if (!rec.chunkOffset) rec.chunkOffset = 0;
            self.records.push(rec);
            self.totalBytes += rec.size;
            self.fileList.appendChild(self._buildFileRow(rec, self.records.length - 1));
        });

        this._updateTitle();
        if (this._autoClose) { clearTimeout(this._autoClose); this._autoClose = null; }
        this.overallBar.classList.remove('rng-up-complete');
        this.pauseBtn.style.display = '';
        this.cancelBtn.style.display = '';
        this._updateOverall();

        if ((wasFinished || !this._busy) && !this.globalPaused) {
            this._protect();
            this._advance();
        }
        if (this.minimized) this.toggleMinimize();
    };

    UploadPanel.prototype._buildUI = function () {
        var self = this;
        this.panel = el('div', { className: 'rng-upload-panel' });
        applyThemeToElement(this.panel);

        var titleBar = el('div', { className: 'rng-up-titlebar' });
        this.titleText = el('span', { className: 'rng-up-title' }, '');
        titleBar.appendChild(this.titleText);

        var btns = el('span', { className: 'rng-up-btns' });
        this.pauseBtn = el('button', { className: 'rng-up-btn', title: 'Pause all' }, '\u23F8');
        this.pauseBtn.addEventListener('click', function (e) { e.stopPropagation(); self.toggleGlobalPause(); });
        this.cancelBtn = el('button', { className: 'rng-up-btn rng-up-btn-cancel', title: 'Cancel all' }, '\u23F9');
        this.cancelBtn.addEventListener('click', function (e) { e.stopPropagation(); self.cancelAll(); });
        var minBtn = el('button', { className: 'rng-up-btn', title: 'Minimize' }, '\u2014');
        minBtn.addEventListener('click', function (e) { e.stopPropagation(); self.toggleMinimize(); });
        var closeBtn = el('button', { className: 'rng-up-btn', title: 'Close' }, '\u00D7');
        closeBtn.addEventListener('click', function (e) { e.stopPropagation(); self.close(); });
        btns.appendChild(this.pauseBtn); btns.appendChild(this.cancelBtn);
        btns.appendChild(minBtn); btns.appendChild(closeBtn);
        titleBar.appendChild(btns);
        this.panel.appendChild(titleBar);

        // Draggable
        var dragging = false, dx = 0, dy = 0;
        titleBar.style.cursor = 'move';
        titleBar.addEventListener('mousedown', function (e) {
            if (e.target.closest('button')) return;
            dragging = true;
            var rect = self.panel.getBoundingClientRect();
            dx = e.clientX - rect.left; dy = e.clientY - rect.top;
            e.preventDefault();
        });
        document.addEventListener('mousemove', function (e) {
            if (!dragging) return;
            self.panel.style.right = 'auto'; self.panel.style.bottom = 'auto';
            self.panel.style.left = (e.clientX - dx) + 'px'; self.panel.style.top = (e.clientY - dy) + 'px';
        });
        document.addEventListener('mouseup', function () { dragging = false; });

        this.body = el('div', { className: 'rng-up-body' });

        this.overallWrap = el('div', { className: 'rng-up-overall' });
        this.overallBar = el('div', { className: 'rng-up-overall-bar' });
        this.overallText = el('div', { className: 'rng-up-overall-text' }, '');
        this.overallWrap.appendChild(this.overallBar);
        this.overallWrap.appendChild(this.overallText);
        this.body.appendChild(this.overallWrap);

        this.fileList = el('div', { className: 'rng-up-filelist' });
        for (var i = 0; i < this.records.length; i++) {
            this.fileList.appendChild(this._buildFileRow(this.records[i], i));
        }
        this.body.appendChild(this.fileList);
        this.panel.appendChild(this.body);
        document.body.appendChild(this.panel);
        this._updateTitle();
        this._updateOverall();
    };

    UploadPanel.prototype._buildFileRow = function (rec, idx) {
        var self = this;
        var row = el('div', { className: 'rng-up-filerow' });
        var iconMap = { done: '\u2714', error: '\u2718', uploading: '\u2B06', paused: '\u23F8', pending: '\u23F3' };
        var icon = el('span', { className: 'rng-up-file-icon' }, iconMap[rec.status] || '\u23F3');
        var name = el('span', { className: 'rng-up-file-name' }, rec.name);
        var sizeText = rec.chunkOffset > 0 && rec.status !== 'done'
            ? formatSize(rec.chunkOffset) + '/' + formatSize(rec.size)
            : formatSize(rec.size);
        var size = el('span', { className: 'rng-up-file-size' }, sizeText);
        var statusText = rec.status === 'error' ? (rec.error || 'error') : rec.status;
        if (rec.status === 'paused' && rec.chunkOffset > 0) {
            statusText = 'paused ' + Math.round(rec.chunkOffset / rec.size * 100) + '%';
        }
        var status = el('span', { className: 'rng-up-file-status' }, statusText);
        var bar = el('div', { className: 'rng-up-file-bar' });
        var barFill = el('div', { className: 'rng-up-file-bar-fill' });
        if (rec.status === 'done') barFill.style.width = '100%';
        else if (rec.chunkOffset > 0) barFill.style.width = Math.round(rec.chunkOffset / rec.size * 100) + '%';
        bar.appendChild(barFill);

        var actions = el('span', { className: 'rng-up-file-actions' });

        var pauseBtn = el('button', { className: 'rng-up-file-actbtn',
            title: rec.status === 'paused' ? 'Resume' : 'Pause' },
            rec.status === 'paused' ? '\u25B6' : '\u23F8');
        pauseBtn.addEventListener('click', function (e) { e.stopPropagation(); self._toggleFileState(idx); });

        var upBtn = el('button', { className: 'rng-up-file-actbtn', title: 'Move up' }, '\u25B2');
        upBtn.addEventListener('click', function (e) { e.stopPropagation(); self._moveFile(idx, -1); });

        var downBtn = el('button', { className: 'rng-up-file-actbtn', title: 'Move down' }, '\u25BC');
        downBtn.addEventListener('click', function (e) { e.stopPropagation(); self._moveFile(idx, 1); });

        var cancelBtn = el('button', { className: 'rng-up-file-actbtn rng-up-file-actbtn-cancel', title: 'Cancel' }, '\u00D7');
        cancelBtn.addEventListener('click', function (e) { e.stopPropagation(); self._cancelFile(idx); });

        actions.appendChild(upBtn); actions.appendChild(downBtn);
        actions.appendChild(pauseBtn); actions.appendChild(cancelBtn);

        if (rec.status === 'done' || rec.status === 'error') actions.style.display = 'none';

        row.appendChild(icon); row.appendChild(name); row.appendChild(size); row.appendChild(status);
        row.appendChild(actions); row.appendChild(bar);
        row._icon = icon; row._status = status; row._barFill = barFill; row._actions = actions; row._size = size;
        if (rec.status === 'done') row.classList.add('rng-up-done');
        if (rec.status === 'error') row.classList.add('rng-up-error');
        if (rec.status === 'paused') row.classList.add('rng-up-file-paused');
        if (rec.status === 'uploading') row.classList.add('rng-up-active');
        return row;
    };

    UploadPanel.prototype._refreshRow = function (idx) {
        var old = this.fileList.children[idx];
        var newRow = this._buildFileRow(this.records[idx], idx);
        this.fileList.replaceChild(newRow, old);
    };

    UploadPanel.prototype._refreshAllRows = function () {
        this.fileList.innerHTML = '';
        for (var i = 0; i < this.records.length; i++) {
            this.fileList.appendChild(this._buildFileRow(this.records[i], i));
        }
    };

    UploadPanel.prototype._updateTitle = function () {
        var pending = 0, paused = 0, done = 0, err = 0;
        for (var i = 0; i < this.records.length; i++) {
            var s = this.records[i].status;
            if (s === 'pending' || s === 'uploading') pending++;
            else if (s === 'paused') paused++;
            else if (s === 'done') done++;
            else err++;
        }
        var parts = [];
        if (this.globalPaused) parts.push('\u23F8 Paused');
        if (this._activeIdx >= 0 && this.records[this._activeIdx])
            parts.push('[' + this.records[this._activeIdx].name + ']');
        parts.push(done + '/' + this.records.length + ' done');
        if (paused) parts.push(paused + ' paused');
        if (pending) parts.push(pending + ' queued');
        if (err) parts.push(err + ' failed');
        this.titleText.textContent = parts.join(' \u2022 ');
    };

    UploadPanel.prototype._updateOverall = function () {
        var uploaded = this._uploadedBytes();
        var effTotal = this._effectiveTotal();
        var pct = Math.min(100, Math.round(uploaded / effTotal * 100));
        this.overallBar.style.width = pct + '%';
        var info = pct + '% \u2022 ' + formatSize(uploaded) + ' / ' + formatSize(effTotal);
        if (this._lastSpeedText) info += ' \u2022 ' + this._lastSpeedText;
        this.overallText.textContent = info;
    };

    UploadPanel.prototype._updateOverallWithSpeed = function (extraBytes) {
        var uploaded = this._uploadedBytes() + extraBytes;
        var effTotal = this._effectiveTotal();
        if (uploaded > effTotal) uploaded = effTotal;
        var pct = Math.min(100, Math.round(uploaded / effTotal * 100));
        this.overallBar.style.width = pct + '%';

        this.speedSamples.push({ time: Date.now(), loaded: uploaded });
        if (this.speedSamples.length > 20) this.speedSamples.shift();
        var speed = 0;
        if (this.speedSamples.length >= 2) {
            var first = this.speedSamples[0], last = this.speedSamples[this.speedSamples.length - 1];
            var dt = (last.time - first.time) / 1000;
            if (dt > 0) speed = (last.loaded - first.loaded) / dt;
        }
        var eta = '';
        if (speed > 0) {
            var rem = Math.max(0, (effTotal - uploaded) / speed);
            if (rem < 60) eta = Math.round(rem) + 's';
            else if (rem < 3600) eta = Math.round(rem / 60) + 'm ' + Math.round(rem % 60) + 's';
            else eta = Math.round(rem / 3600) + 'h ' + Math.round((rem % 3600) / 60) + 'm';
        }
        var speedText = '';
        if (speed > 0) speedText = formatSize(speed) + '/s';
        if (eta) speedText += (speedText ? ' \u2022 ' : '') + '~' + eta;
        if (speedText) this._lastSpeedText = speedText;

        var info = pct + '% \u2022 ' + formatSize(uploaded) + ' / ' + formatSize(effTotal);
        if (this._lastSpeedText) info += ' \u2022 ' + this._lastSpeedText;
        this.overallText.textContent = info;
    };

    UploadPanel.prototype.toggleMinimize = function () {
        this.minimized = !this.minimized;
        this.body.style.display = this.minimized ? 'none' : '';
    };

    UploadPanel.prototype.toggleGlobalPause = function () {
        this.globalPaused = !this.globalPaused;
        if (this.globalPaused) {
            this.pauseBtn.textContent = '\u25B6';
            this.pauseBtn.title = 'Resume all';
            this.overallBar.classList.add('rng-up-paused');
            // Mark the active file as paused so the chunk loop stops
            if (this._activeIdx >= 0 && this.records[this._activeIdx].status === 'uploading') {
                this.records[this._activeIdx].status = 'paused';
                UploadDB.update(this.records[this._activeIdx].id, { status: 'paused' });
                this._refreshRow(this._activeIdx);
                this._activeIdx = -1;
            }
        } else {
            this.pauseBtn.textContent = '\u23F8';
            this.pauseBtn.title = 'Pause all';
            this.overallBar.classList.remove('rng-up-paused');
            this.speedSamples = [];
            // Resume all paused files back to pending
            for (var i = 0; i < this.records.length; i++) {
                if (this.records[i].status === 'paused') {
                    this.records[i].status = 'pending';
                    UploadDB.update(this.records[i].id, { status: 'pending' });
                    this._refreshRow(i);
                }
            }
            this._advance();
        }
        this._updateTitle();
    };

    UploadPanel.prototype.cancelAll = function () {
        var remaining = this.records.filter(function (r) {
            return r.status === 'pending' || r.status === 'uploading' || r.status === 'paused';
        });
        if (!remaining.length) { this.close(); return; }
        if (!confirm('Cancel ' + remaining.length + ' remaining upload(s)?')) return;

        // Mark all as error in memory
        for (var i = 0; i < this.records.length; i++) {
            var s = this.records[i].status;
            if (s === 'pending' || s === 'uploading' || s === 'paused') {
                this.records[i].status = 'error'; this.records[i].error = 'Cancelled';
            }
        }

        // Abort any in-flight XHR
        if (this._currentXhr) { try { this._currentXhr.abort(); } catch (e) {} this._currentXhr = null; }
        this._busy = false;
        this._activeIdx = -1;
        this.speedSamples = [];

        this._refreshAllRows();
        this._unprotect();
        this.pauseBtn.style.display = 'none'; this.cancelBtn.style.display = 'none';
        this.titleText.textContent = '\u23F9 Cancelled';
        this._updateOverall();

        // Delete ALL records from IDB (done + cancelled)
        UploadDB.clearAll();

        var results = this.results;
        this.onCompleteCallbacks.forEach(function (cb) { if (cb) cb(results); });
    };

    /** Toggle a single file: pending↔paused. Active uploads pause after current chunk. */
    UploadPanel.prototype._toggleFileState = function (idx) {
        var rec = this.records[idx];
        if (rec.status === 'pending') {
            rec.status = 'paused';
            UploadDB.update(rec.id, { status: 'paused' });
        } else if (rec.status === 'paused') {
            rec.status = 'pending';
            UploadDB.update(rec.id, { status: 'pending' });
            if (!this._busy && !this.globalPaused) this._advance();
        } else if (rec.status === 'uploading') {
            // Mark as paused — the chunk loop checks status and will stop
            rec.status = 'paused';
            UploadDB.update(rec.id, { status: 'paused', chunkOffset: rec.chunkOffset });
            this._activeIdx = -1;
            // Don't abort XHR — let current chunk finish, it will check status
        } else {
            return;
        }
        this._refreshRow(idx);
        this._updateTitle();
    };

    /** Cancel a single file */
    UploadPanel.prototype._cancelFile = function (idx) {
        var rec = this.records[idx];
        if (rec.status === 'done' || rec.status === 'error') return;

        var wasActive = (rec.status === 'uploading');
        rec.status = 'error'; rec.error = 'Cancelled';

        // Remove from IDB entirely so it never resurrects
        UploadDB.remove(rec.id);

        if (wasActive && this._currentXhr) {
            try { this._currentXhr.abort(); } catch (e) {}
            this._currentXhr = null;
            this._busy = false;
            this._activeIdx = -1;
        }

        this.speedSamples = [];
        this._refreshRow(idx);
        this._updateTitle();
        this._updateOverall();

        if (!this._busy && !this.globalPaused) this._advance();
    };

    /** Move a file in the queue */
    UploadPanel.prototype._moveFile = function (idx, dir) {
        var target = idx + dir;
        if (target < 0 || target >= this.records.length) return;
        if (idx === this._activeIdx || target === this._activeIdx) return;
        var rec = this.records[idx];
        if (rec.status !== 'pending' && rec.status !== 'paused') return;

        var tmp = this.records[idx];
        this.records[idx] = this.records[target];
        this.records[target] = tmp;
        this._refreshAllRows();
    };

    UploadPanel.prototype._protect = function () {
        var self = this;
        if (!this._beforeUnload) {
            this._beforeUnload = function (e) { e.preventDefault(); e.returnValue = ''; return ''; };
            window.addEventListener('beforeunload', this._beforeUnload);
        }
        if (this.stallTimer) clearInterval(this.stallTimer);
        this.stallTimer = setInterval(function () {
            if (self.globalPaused || !self._busy) return;
            var elapsed = (Date.now() - self.lastProgressTime) / 1000;
            if (elapsed > 30) {
                self.overallBar.classList.add('rng-progress-stall');
            }
        }, 5000);
    };

    UploadPanel.prototype._unprotect = function () {
        if (this._beforeUnload) { window.removeEventListener('beforeunload', this._beforeUnload); this._beforeUnload = null; }
        if (this.stallTimer) { clearInterval(this.stallTimer); this.stallTimer = null; }
    };

    /** Pick the next pending file and start uploading it */
    UploadPanel.prototype._advance = function () {
        if (this.globalPaused) { this._updateTitle(); return; }
        if (this._busy) return;

        var idx = this._nextPendingIdx();
        if (idx < 0) {
            this._activeIdx = -1;
            if (this._isFinished()) this._finish();
            else this._updateTitle();
            return;
        }

        var rec = this.records[idx];
        rec.status = 'uploading';
        UploadDB.update(rec.id, { status: 'uploading' });
        this._activeIdx = idx;
        this._refreshRow(idx);
        this._updateTitle();

        this._sendNextChunk(idx);
    };

    /** Send the next chunk for the file at idx */
    UploadPanel.prototype._sendNextChunk = function (idx) {
        var self = this;
        var rec = this.records[idx];

        // Check if this file was paused or cancelled since we started
        if (rec.status !== 'uploading') {
            this._busy = false;
            this._activeIdx = -1;
            this._advance();
            return;
        }

        var offset = rec.chunkOffset || 0;
        var end = Math.min(offset + CHUNK_SIZE, rec.size);
        var isLast = (end >= rec.size);
        var chunk = rec.blob.slice(offset, end);

        var fd = new FormData();
        fd.append('call', 'plugin_mediaplus_chunk_upload');
        fd.append('sectok', getConf('sectok'));
        fd.append('upload_id', rec.uploadId);
        fd.append('ns', rec.ns);
        fd.append('name', rec.name);
        fd.append('offset', offset);
        fd.append('total_size', rec.size);
        fd.append('is_last', isLast ? '1' : '0');
        fd.append('chunk', chunk, rec.name);

        var xhr = new XMLHttpRequest();
        this._currentXhr = xhr;
        this._busy = true;
        xhr.open('POST', DOKU_BASE + 'lib/exe/ajax.php', true);

        var row = this.fileList.children[idx];

        xhr.upload.addEventListener('progress', function (e) {
            if (!e.lengthComputable || self._currentXhr !== xhr) return;
            self.lastProgressTime = Date.now();
            self.overallBar.classList.remove('rng-progress-stall');

            // Per-file progress: offset + chunk progress
            var fileSent = offset + e.loaded;
            var filePct = Math.min(100, Math.round(fileSent / rec.size * 100));
            if (row._barFill) row._barFill.style.width = filePct + '%';
            if (row._status) row._status.textContent = filePct + '%';

            // Overall progress
            self._updateOverallWithSpeed(e.loaded);
        });

        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;

            // Only clear busy if this is still our XHR
            if (self._currentXhr === xhr) {
                self._currentXhr = null;
                self._busy = false;
            }

            // If file was paused/cancelled during this chunk, stop here
            if (rec.status !== 'uploading') {
                // Try to salvage the offset from the response if chunk succeeded
                try {
                    var pauseData = JSON.parse(xhr.responseText);
                    if (pauseData.success && pauseData.offset) rec.chunkOffset = pauseData.offset;
                    else rec.chunkOffset = end; // chunk was sent fully
                } catch (e2) {
                    // If parse fails (aborted), keep existing offset
                }
                UploadDB.update(rec.id, { chunkOffset: rec.chunkOffset });
                var pPct = Math.min(100, Math.round(rec.chunkOffset / rec.size * 100));
                if (row._barFill) row._barFill.style.width = pPct + '%';
                if (row._status) {
                    row._status.textContent = rec.status === 'paused' ? 'paused ' + pPct + '%' : rec.status;
                }
                self._updateTitle();
                self._updateOverall();
                if (!self._busy && !self.globalPaused) self._advance();
                return;
            }

            if (xhr.status === 0) {
                rec.status = 'error'; rec.error = 'Network error';
                UploadDB.update(rec.id, { status: 'error', error: 'Network error' });
                self.results.push({ name: rec.name, success: false, error: 'Network error' });
                self._activeIdx = -1;
                self._refreshRow(idx);
                self._updateTitle(); self._updateOverall();
                self._advance();
                return;
            }

            try {
                var data = JSON.parse(xhr.responseText);
                if (!data.success) {
                    rec.status = 'error'; rec.error = data.error || 'Server error';
                    UploadDB.update(rec.id, { status: 'error', error: rec.error });
                    self.results.push({ name: rec.name, success: false, error: rec.error });
                    self._activeIdx = -1;
                    self._refreshRow(idx);
                    self._updateTitle(); self._updateOverall();
                    self._advance();
                    return;
                }

                // Chunk accepted
                rec.chunkOffset = data.offset || end;
                UploadDB.update(rec.id, { chunkOffset: rec.chunkOffset });

                if (data.finalized) {
                    // File complete!
                    rec.status = 'done';
                    UploadDB.update(rec.id, { status: 'done', uploadedId: data.file ? data.file.id : null });
                    self.results.push({ name: rec.name, success: true, file: data.file });
                    self._activeIdx = -1;
                    self._refreshRow(idx);
                    self._updateTitle(); self._updateOverall();
                    self._advance();
                } else {
                    // Update row in-place (no DOM rebuild — prevents flash)
                    var filePct = Math.min(100, Math.round(rec.chunkOffset / rec.size * 100));
                    if (row._barFill) row._barFill.style.width = filePct + '%';
                    if (row._status) row._status.textContent = filePct + '%';
                    if (row._size) row._size.textContent = formatSize(rec.chunkOffset) + '/' + formatSize(rec.size);
                    // Send next chunk immediately
                    self._sendNextChunk(idx);
                }
            } catch (e) {
                rec.status = 'error'; rec.error = 'HTTP ' + xhr.status;
                UploadDB.update(rec.id, { status: 'error', error: rec.error });
                self.results.push({ name: rec.name, success: false, error: 'Server error (HTTP ' + xhr.status + ')' });
                self._activeIdx = -1;
                self._refreshRow(idx);
                self._updateTitle(); self._updateOverall();
                self._advance();
            }
        };
        xhr.send(fd);
    };

    UploadPanel.prototype._finish = function () {
        this._unprotect();
        this.pauseBtn.style.display = 'none';
        this.cancelBtn.style.display = 'none';
        var ok = this.results.filter(function (r) { return r.success; }).length;
        var failed = this.results.filter(function (r) { return !r.success; }).length;
        this.overallBar.style.width = '100%';
        this.overallBar.classList.add('rng-up-complete');
        this.titleText.textContent = '\u2714 Done \u2014 ' + ok + ' uploaded' + (failed ? ', ' + failed + ' failed' : '');
        this.overallText.textContent = 'Complete \u2014 ' + formatSize(this._doneBytes()) + ' in ' +
            Math.round((Date.now() - this.startTime) / 1000) + 's';
        // Clear all records from IDB — everything is done or errored
        UploadDB.clearAll();
        var results = this.results;
        this.onCompleteCallbacks.forEach(function (cb) { if (cb) cb(results); });
        if (!failed) {
            var self = this;
            this._autoClose = setTimeout(function () { self.close(); }, 8000);
        }
    };

    UploadPanel.prototype.close = function () {
        if (this._busy) {
            var pending = this.records.filter(function (r) {
                return r.status === 'pending' || r.status === 'uploading' || r.status === 'paused';
            }).length;
            if (pending > 0 && !confirm('Hide upload panel? Active upload will continue in background.')) return;
        }
        this._unprotect();
        if (this._autoClose) clearTimeout(this._autoClose);
        if (this.panel && this.panel.parentNode) this.panel.parentNode.removeChild(this.panel);
        this.panel = null;
        if (activeUploadPanel === this) activeUploadPanel = null;
        // If no work left, ensure IDB is clean
        if (this._isFinished()) UploadDB.clearAll();
    };

    /** Check for pending uploads in IDB and resume. Called on Ranger init. */
    function checkPendingUploads(rangerInstance) {
        if (activeUploadPanel && activeUploadPanel.panel) return;

        UploadDB.getPending(function (pending) {
            if (!pending.length) return;

            // Reset uploading → pending (interrupted by page unload)
            var toReset = pending.filter(function (r) { return r.status === 'uploading'; });
            var remaining = toReset.length;
            if (!remaining) { doResume(); return; }
            toReset.forEach(function (r) {
                UploadDB.update(r.id, { status: 'pending' }, function () {
                    r.status = 'pending'; remaining--;
                    if (remaining <= 0) doResume();
                });
            });

            function doResume() {
                UploadDB.getAll(function (all) {
                    // Only resume records that have a blob — records without blobs are stale
                    var valid = all.filter(function (r) { return r.blob && (r.status === 'pending' || r.status === 'paused'); });
                    if (!valid.length) {
                        // Nothing resumable — clean up any stale records
                        UploadDB.clearAll();
                        return;
                    }

                    if (rangerInstance) rangerInstance.showMsg('\u26A0 Resuming ' + pending.length + ' upload(s) from previous session\u2026');

                    var onComplete = function (results) {
                        if (!rangerInstance || rangerInstance.destroyed) return;
                        var ids = results.filter(function (r) { return r.success && r.file; }).map(function (r) { return r.file.id; });
                        if (ids.length > 1) rangerInstance._pendingSelectMulti = ids;
                        else if (ids.length === 1) rangerInstance._pendingSelect = ids[0];
                        rangerInstance.loadCurrent();
                        rangerInstance.showMsg(results.filter(function (r) { return r.success; }).length + ' upload(s) completed');
                    };

                    if (activeUploadPanel && activeUploadPanel.panel) {
                        activeUploadPanel.addRecords(valid, onComplete);
                    } else {
                        var panel = new UploadPanel(valid, onComplete);
                        panel.start();
                    }
                });
            }
        });
    }


    // ════════════════════════════════════════════════════════════════
    //  FILE VIEWER — floating modal with navigation and editing
    // ════════════════════════════════════════════════════════════════

    /**
     * @param {Array} files     - all viewable files for prev/next navigation
     * @param {number} index    - starting index
     * @param {function} onSave  - callback when an edit is saved
     * @param {function} onClose - callback when viewer is closed
     */
    function FileViewer(files, index, onSave, onClose) {
        this.files = files;
        this.index = index || 0;
        this.onSave = onSave;
        this.onClose = onClose;
        this.overlay = null;
        this.editing = false;
        // Edit state
        this.canvas = null;
        this.ctx = null;
        this.editImg = null;
        this.rot = 0;
        this.fH = false;
        this.fV = false;
        // Zoom/pan state
        this.zoom = 1;
        this.panX = 0;
        this.panY = 0;
        this.isPanning = false;
        this.panStartX = 0;
        this.panStartY = 0;
        this.imgEl = null;
        this.fullscreen = false;
    }

    FileViewer.prototype.file = function () { return this.files[this.index]; };

    FileViewer.prototype.open = function () {
        var self = this;
        this.overlay = el('div', { className: 'fv-overlay' });

        // Backdrop click closes
        var backdrop = el('div', { className: 'fv-backdrop', onClick: function () { self.close(); } });
        this.overlay.appendChild(backdrop);

        // Main dialog
        this.dialog = el('div', { className: 'fv-dialog' });
        applyThemeToElement(this.dialog);

        // Top bar
        this.topBar = el('div', { className: 'fv-topbar' });
        this.titleEl = el('span', { className: 'fv-title' });
        this.topBar.appendChild(this.titleEl);

        this.topBarRight = el('div', { className: 'fv-topbar-right' });
        this.topBar.appendChild(this.topBarRight);
        this.dialog.appendChild(this.topBar);

        // Content area
        this.contentArea = el('div', { className: 'fv-content' });
        this.dialog.appendChild(this.contentArea);

        // Bottom bar
        this.bottomBar = el('div', { className: 'fv-bottombar' });
        this.infoEl = el('span', { className: 'fv-info' });
        this.bottomBar.appendChild(this.infoEl);
        this.hintEl = el('span', { className: 'fv-hint' });
        this.bottomBar.appendChild(this.hintEl);
        this.dialog.appendChild(this.bottomBar);

        this.overlay.appendChild(this.dialog);
        document.body.appendChild(this.overlay);
        document.body.classList.add('fv-noscroll');

        // Keyboard
        this._onKey = function (e) { self.handleKey(e); };
        document.addEventListener('keydown', this._onKey);

        this.render();
    };

    FileViewer.prototype.render = function () {
        var f = this.file();
        if (!f) { this.close(); return; }

        // Title
        this.titleEl.textContent = f.name;

        // Reset topbar buttons
        this.topBarRight.innerHTML = '';
        var self = this;

        if (!this.editing) {
            // View mode buttons
            if (getConf('externalEditor') && !f._zipEntry) {
                this.topBarRight.appendChild(this._btn('E', 'Open in external editor [E]', function () { self.openExternal(); }));
            }
            this.topBarRight.appendChild(this._btn('\u2193', 'Download [D]', function () {
                var a = document.createElement('a'); a.href = f.url; a.download = f.name; a.click();
            }));
            this.topBarRight.appendChild(this._btn(this.fullscreen ? '\u2750' : '\u2922', this.fullscreen ? 'Exit fullscreen [f]' : 'Fullscreen [f]', function () { self.toggleFullscreen(); }));
            if (this.files.length > 1) {
                this.topBarRight.appendChild(this._btn('\u276E', 'Prev [h]', function () { self.nav(-1); }));
                this.topBarRight.appendChild(this._btn('\u276F', 'Next [l]', function () { self.nav(1); }));
            }
            this.topBarRight.appendChild(this._btn('\u00D7', 'Close [q]', function () { self.close(); }));

            // Render content
            this.contentArea.innerHTML = '';
            this.renderViewContent(f);

            // Side navigation click zones
            if (this.files.length > 1) {
                var prevZone = el('div', {
                    className: 'fv-nav-zone fv-nav-prev',
                    onClick: function () { self.nav(-1); },
                    title: 'Previous file'
                });
                prevZone.innerHTML = '<span class="fv-nav-arrow">\u276E</span>';
                this.contentArea.appendChild(prevZone);

                var nextZone = el('div', {
                    className: 'fv-nav-zone fv-nav-next',
                    onClick: function () { self.nav(1); },
                    title: 'Next file'
                });
                nextZone.innerHTML = '<span class="fv-nav-arrow">\u276F</span>';
                this.contentArea.appendChild(nextZone);
            }

            // Hints
            var hints = '';
            if (f.isImage) {
                hints += '+/-:zoom  0:reset  Shift+\u2190\u2191\u2192\u2193:pan  ';
            } else if (this._viewType === 'pdf') {
                hints += 'click PDF to scroll  ';
            } else if (this._viewType === 'video') {
                hints += 'click video for controls  ';
            } else if (this._viewType === 'audio') {
                hints += 'click audio for controls  ';
            }
            if (getConf('externalEditor') && !f._zipEntry) {
                hints += 'E:external  ';
            }
            hints += (this.files.length > 1 ? 'h/l:\u2190\u2192  ' : '') + 'D:download  f:fullscreen  q:close';
            this.hintEl.textContent = hints;
        } else {
            // Edit mode buttons
            this.topBarRight.appendChild(this._btn('\u21BB', 'Rotate CW', function () { self.editRotate(90); }));
            this.topBarRight.appendChild(this._btn('\u21BA', 'Rotate CCW', function () { self.editRotate(-90); }));
            this.topBarRight.appendChild(this._btn('\u21C4', 'Flip H', function () { self.editFlip('h'); }));
            this.topBarRight.appendChild(this._btn('\u21C5', 'Flip V', function () { self.editFlip('v'); }));
            this.topBarRight.appendChild(this._btn('Save copy', 'Save as new file', function () { self.editSave(true); }));
            this.topBarRight.appendChild(this._btn('Overwrite', 'Replace original', function () { self.editSave(false); }));
            this.topBarRight.appendChild(this._btn('Cancel', 'Exit edit mode', function () { self.exitEditMode(); }));

            this.hintEl.textContent = 'Escape:cancel';
        }

        // Info line
        this.updateZoomInfo();
    };

    FileViewer.prototype._btn = function (label, title, handler) {
        return el('button', { className: 'fv-btn', title: title, onClick: handler }, label);
    };

    /** Render the file content in view mode */
    FileViewer.prototype.renderViewContent = function (f) {
        var wrap = this.contentArea;
        this._viewType = 'other'; // reset

        if (f.isImage) {
            this._viewType = 'image';
            this.zoom = 1; this.panX = 0; this.panY = 0;
            var self = this;

            var imgWrap = el('div', { className: 'fv-zoom-wrap' });
            this.imgEl = el('img', {
                src: f.url,
                alt: escAttr(f.name),
                className: 'fv-image',
                draggable: 'false'
            });
            imgWrap.appendChild(this.imgEl);
            wrap.appendChild(imgWrap);

            this.applyZoom();

            // Mouse wheel zoom
            imgWrap.addEventListener('wheel', function (e) {
                e.preventDefault();
                var delta = e.deltaY > 0 ? -1 : 1;
                var step = 0.15;
                var oldZoom = self.zoom;
                self.zoom = Math.max(0.1, Math.min(20, self.zoom + delta * step * self.zoom));

                // Zoom toward mouse pointer
                var rect = imgWrap.getBoundingClientRect();
                var mx = e.clientX - rect.left - rect.width / 2;
                var my = e.clientY - rect.top - rect.height / 2;
                var ratio = self.zoom / oldZoom;
                self.panX = mx - ratio * (mx - self.panX);
                self.panY = my - ratio * (my - self.panY);

                self.applyZoom();
            }, { passive: false });

            // Click + drag to pan
            imgWrap.addEventListener('mousedown', function (e) {
                if (self.zoom <= 1) return;
                e.preventDefault();
                self.isPanning = true;
                self.panStartX = e.clientX - self.panX;
                self.panStartY = e.clientY - self.panY;
                imgWrap.style.cursor = 'grabbing';
            });
            var onMove = function (e) {
                if (!self.isPanning) return;
                self.panX = e.clientX - self.panStartX;
                self.panY = e.clientY - self.panStartY;
                self.applyZoom();
            };
            var onUp = function () {
                self.isPanning = false;
                imgWrap.style.cursor = self.zoom > 1 ? 'grab' : '';
            };
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);

            // Clean up listeners when viewer navigates or closes
            this._zoomCleanup = function () {
                document.removeEventListener('mousemove', onMove);
                document.removeEventListener('mouseup', onUp);
            };

            return;
        }

        var ext = (f.ext || '').toLowerCase();

        // PDF embed
        if (ext === 'pdf') {
            this._viewType = 'pdf';
            this._pdfIframe = el('iframe', {
                src: f.url,
                className: 'fv-embed'
            });
            wrap.appendChild(this._pdfIframe);

            // Hint overlay — click the PDF to scroll it
            var prompt = el('div', { className: 'fv-pdf-prompt' });
            prompt.innerHTML = '<span class="fv-pdf-prompt-text">Click the PDF to scroll it</span>';
            wrap.appendChild(prompt);

            // Hide prompt once user clicks the PDF
            this._pdfIframe.addEventListener('load', function () {
                // Clicking inside the iframe gives it native focus,
                // allowing keyboard scrolling within the PDF viewer
            });
            this._pdfIframe.addEventListener('mouseenter', function () {
                prompt.style.opacity = '0';
            });
            wrap.addEventListener('mouseleave', function () {
                prompt.style.opacity = '';
            });

            return;
        }

        // Video
        if (['mp4', 'webm', 'ogg', 'mov', 'mkv', 'avi'].indexOf(ext) >= 0) {
            this._viewType = 'video';
            var video = el('video', {
                src: f.url,
                className: 'fv-video',
                controls: 'controls',
                autoplay: 'autoplay'
            });
            wrap.appendChild(video);
            return;
        }

        // Audio
        if (['mp3', 'wav', 'ogg', 'flac', 'aac'].indexOf(ext) >= 0) {
            this._viewType = 'audio';
            var audioWrap = el('div', { className: 'fv-audio-wrap' });
            audioWrap.appendChild(el('div', { className: 'fv-audio-icon' }, '\uD83C\uDFB5\uFE0F'));
            audioWrap.appendChild(el('div', { className: 'fv-audio-name' }, f.name));
            var audio = el('audio', { src: f.url, controls: 'controls', autoplay: 'autoplay' });
            audioWrap.appendChild(audio);
            wrap.appendChild(audioWrap);
            return;
        }

        // Text-ish files
        if (['txt', 'md', 'csv', 'log', 'json', 'xml', 'html', 'css', 'js', 'php', 'py', 'sh', 'conf', 'ini', 'yml', 'yaml'].indexOf(ext) >= 0) {
            var pre = el('pre', { className: 'fv-text-loading' }, 'loading\u2026');
            wrap.appendChild(pre);
            // Fetch text content
            var xhr = new XMLHttpRequest();
            xhr.open('GET', f.url, true);
            xhr.onload = function () {
                if (xhr.status === 200) {
                    pre.className = 'fv-text';
                    pre.textContent = xhr.responseText;
                } else {
                    pre.textContent = 'Could not load file.';
                }
            };
            xhr.onerror = function () { pre.textContent = 'Could not load file.'; };
            xhr.send();
            return;
        }

        // Fallback: file info + download prompt
        var info = el('div', { className: 'fv-generic' });
        info.innerHTML =
            '<div class="fv-generic-icon">' + getFileIcon(f) + '</div>' +
            '<div class="fv-generic-name">' + esc(f.name) + '</div>' +
            '<div class="fv-generic-meta">' + esc(f.mime || f.ext) + ' \u2502 ' + esc(formatSize(f.size)) + '</div>' +
            '<div class="fv-generic-meta">' + esc(formatDate(f.mtime)) + '</div>' +
            '<div class="fv-generic-id"><code>' + esc(f.id) + '</code></div>';
        var dlBtn = el('button', { className: 'fv-btn fv-download-btn', onClick: function () {
            var a = document.createElement('a'); a.href = f.url; a.download = f.name; a.click();
        } }, '\u2193 Download');
        info.appendChild(dlBtn);
        wrap.appendChild(info);
    };

    /** Apply current zoom level and pan offset to the image */
    FileViewer.prototype.applyZoom = function () {
        if (!this.imgEl) return;
        this.imgEl.style.transform = 'translate(' + this.panX + 'px, ' + this.panY + 'px) scale(' + this.zoom + ')';
        var wrap = this.imgEl.parentElement;
        if (wrap) wrap.style.cursor = this.zoom > 1 ? 'grab' : '';
        this.updateZoomInfo();
    };

    /** Zoom by a delta factor (positive = zoom in), anchored to viewport center */
    FileViewer.prototype.zoomBy = function (delta) {
        var oldZoom = this.zoom;
        this.zoom = Math.max(0.1, Math.min(20, this.zoom + delta * 0.25 * this.zoom));
        // Adjust pan so the viewport center stays fixed
        var ratio = this.zoom / oldZoom;
        this.panX = this.panX * ratio;
        this.panY = this.panY * ratio;
        this.applyZoom();
    };

    /** Reset zoom to fit */
    FileViewer.prototype.zoomReset = function () {
        this.zoom = 1; this.panX = 0; this.panY = 0;
        this.applyZoom();
    };

    /** Update info bar with zoom level */
    FileViewer.prototype.updateZoomInfo = function () {
        if (!this.infoEl) return;
        var f = this.file(); if (!f) return;
        var parts = [];
        parts.push((this.index + 1) + '/' + this.files.length);
        parts.push(formatSize(f.size));
        if (f.width && f.height) parts.push(f.width + '\u00D7' + f.height);
        parts.push(f.ext.toUpperCase());
        if (f.isImage && !this.editing) parts.push(Math.round(this.zoom * 100) + '%');
        this.infoEl.textContent = parts.join('  \u2502  ');
    };

    /** Clean up zoom/PDF event listeners */
    FileViewer.prototype.cleanupZoom = function () {
        if (this._zoomCleanup) { this._zoomCleanup(); this._zoomCleanup = null; }
        this.imgEl = null;
        this._pdfIframe = null;
    };

    /** Navigate to prev/next file */
    FileViewer.prototype.nav = function (dir) {
        if (this.editing) return;
        if (this.files.length <= 1) return;
        this.cleanupZoom();
        this.index = (this.index + dir + this.files.length) % this.files.length;
        this.render();
    };

    /** Enter image edit mode */
    FileViewer.prototype.enterEditMode = function () {
        var f = this.file();
        if (!f || !f.isImage) return;
        this.cleanupZoom();
        this.editing = true;
        this.rot = 0; this.fH = false; this.fV = false;

        // Replace content with canvas
        this.contentArea.innerHTML = '';
        var canvasWrap = el('div', { className: 'fv-canvas-wrap' });
        this.canvas = el('canvas', { className: 'fv-canvas' });
        canvasWrap.appendChild(this.canvas);
        this.contentArea.appendChild(canvasWrap);

        var self = this;
        this.editImg = new Image();
        this.editImg.crossOrigin = 'anonymous';
        this.editImg.onload = function () {
            self.ctx = self.canvas.getContext('2d');
            self.editDraw();
        };
        this.editImg.src = f.url;

        this.render(); // re-render topbar/bottombar
    };

    FileViewer.prototype.exitEditMode = function () {
        this.editing = false;
        this.canvas = null; this.ctx = null; this.editImg = null;
        this.render();
    };

    FileViewer.prototype.editDraw = function () {
        if (!this.editImg || !this.ctx) return;
        var w = this.editImg.width, h = this.editImg.height;
        var sw = (Math.abs(this.rot) % 180) !== 0;
        var cw = sw ? h : w, ch = sw ? w : h;
        this.canvas.width = cw; this.canvas.height = ch;
        this.ctx.save();
        this.ctx.translate(cw / 2, ch / 2);
        this.ctx.rotate(this.rot * Math.PI / 180);
        if (this.fH) this.ctx.scale(-1, 1);
        if (this.fV) this.ctx.scale(1, -1);
        this.ctx.drawImage(this.editImg, -w / 2, -h / 2, w, h);
        this.ctx.restore();
    };

    FileViewer.prototype.editRotate = function (deg) {
        this.rot = (this.rot + deg + 360) % 360;
        this.editDraw();
    };

    FileViewer.prototype.editFlip = function (axis) {
        if (axis === 'h') this.fH = !this.fH;
        else this.fV = !this.fV;
        this.editDraw();
    };

    FileViewer.prototype.editSave = function (asNew) {
        if (!this.canvas) return;
        var dataUrl = this.canvas.toDataURL('image/png');
        var self = this;
        Ajax.call('save_edit', {
            id: this.file().id,
            save_as_new: asNew ? '1' : '0',
            image_data: dataUrl
        }, function () {
            self.editing = false;
            if (self.onSave) self.onSave();
            self.render();
        }, function (err) {
            self.hintEl.textContent = 'Error: ' + err;
        });
    };

    /** Keyboard handler for the viewer */
    FileViewer.prototype.handleKey = function (e) {
        var ae = document.activeElement;
        if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;

        var key = e.key;
        var f = this.file();
        var isPdf = this._viewType === 'pdf';
        var isImage = f && f.isImage && !this.editing;
        var isZoomed = isImage && this.zoom > 1;

        // For PDFs: block ALL keys from scrolling the parent page.
        // The user clicks the PDF iframe directly to scroll it — the browser's
        // PDF viewer handles its own keyboard input once it has native focus.
        // We only intercept close and navigation keys.
        if (isPdf) {
            e.preventDefault();
            e.stopImmediatePropagation();

            if (key === 'Escape' || key === 'q') {
                this.close();
                return;
            }
            if (key === 'h' || key === 'ArrowLeft') { this.nav(-1); return; }
            if (key === 'l' || key === 'ArrowRight') { this.nav(1); return; }
            if (key === 'f') { this.toggleFullscreen(); return; }
            if (key === 'D' && f && f.url) {
                var a = document.createElement('a'); a.href = f.url; a.download = f.name; a.click();
                return;
            }
            // All other keys are swallowed to prevent background scrolling
            return;
        }

        // For everything else: block all keys from reaching Ranger
        e.preventDefault();
        e.stopImmediatePropagation();

        // Shift+Arrow: pan when zoomed into an image
        if (isZoomed && e.shiftKey) {
            var panStep = 80;
            switch (key) {
                case 'ArrowLeft':  this.panX += panStep; this.applyZoom(); return;
                case 'ArrowRight': this.panX -= panStep; this.applyZoom(); return;
                case 'ArrowUp':    this.panY += panStep; this.applyZoom(); return;
                case 'ArrowDown':  this.panY -= panStep; this.applyZoom(); return;
                case 'H':          this.panX += panStep; this.applyZoom(); return;
                case 'J':          this.panY -= panStep; this.applyZoom(); return;
                case 'K':          this.panY += panStep; this.applyZoom(); return;
                case 'L':          this.panX -= panStep; this.applyZoom(); return;
            }
        }

        switch (key) {
            case 'Escape':
            case 'q':
                if (this.editing) this.exitEditMode();
                else this.close();
                break;
            case 'h':
            case 'ArrowLeft':
                this.nav(-1);
                break;
            case 'l':
            case 'ArrowRight':
                this.nav(1);
                break;
            case 'E':
                if (!this.editing && getConf('externalEditor')) this.openExternal();
                break;
            // Zoom
            case '+':
            case '=':
                if (isImage) this.zoomBy(1);
                break;
            case '-':
            case '_':
                if (isImage) this.zoomBy(-1);
                break;
            case '0':
                if (isImage) this.zoomReset();
                break;
            case 'f':
                if (!this.editing) this.toggleFullscreen();
                break;
            case 'D':
                if (f && f.url) {
                    var a = document.createElement('a'); a.href = f.url; a.download = f.name; a.click();
                }
                break;
        }
    };

    FileViewer.prototype.close = function () {
        if (this.editing) this.editing = false;
        this.cleanupZoom();
        if (this._onKey) document.removeEventListener('keydown', this._onKey);
        if (this.overlay) this.overlay.remove();
        this.overlay = null;
        document.body.classList.remove('fv-noscroll');
        if (this.onClose) this.onClose();
    };

    FileViewer.prototype.toggleFullscreen = function () {
        this.fullscreen = !this.fullscreen;
        if (this.dialog) {
            this.dialog.classList.toggle('fv-fullscreen', this.fullscreen);
        }
        // Re-render to update the button label and hints
        this.render();
    };

    FileViewer.prototype.openExternal = function () {
        var tpl = getConf('externalEditor');
        if (!tpl) return;
        var f = this.file();
        if (!f) return;
        Ajax.call('dl_token', { media: f.id }, function (data) {
            var fileUrl = data.url;
            if (data.uploadUrl) {
                fileUrl += '|' + data.uploadUrl;
            }
            var uri = tpl.replace(/\{url\}/g, encodeURIComponent(fileUrl))
                         .replace(/\{url:raw\}/g, fileUrl);
            window.open(uri, '_blank');
        }, function (err) {
            console.error('[MediaPlus] External editor token error:', err);
        });
    };

    // ════════════════════════════════════════════════════════════════
    //  INSERT DIALOG — keyboard-driven media insertion
    // ════════════════════════════════════════════════════════════════

    /**
     * DokuWiki media syntax:
     *   {{id}}              — inline (no alignment)
     *   {{id }}             — left aligned (space after)
     *   {{ id}}             — right aligned (space before)
     *   {{ id }}            — centered (spaces both sides)
     *   {{id?200}}          — width 200px
     *   {{id?200x150}}      — width x height
     *   {{id?direct}}       — direct link to file
     *   {{id?nolink}}       — no link
     *   {{id?linkonly}}     — show link text only
     *   {{id?200&direct}}   — combined params
     *   {{id|caption}}      — with caption/title
     *
     * @param {object}   file      — file object from Ranger
     * @param {function} onInsert  — callback(syntaxString)
     * @param {function} onCancel  — callback when dialog is dismissed
     */
    function InsertDialog(file, onInsert, onCancel) {
        this.file = file;
        this.onInsert = onInsert;
        this.onCancel = onCancel;
        this.overlay = null;

        // Options
        this.align = 0;     // 0=none, 1=left, 2=center, 3=right
        this.sizeIdx = 0;   // 0=original, 1..4=presets, 5=custom
        this.customW = '';
        this.customH = '';
        this.linkIdx = 0;   // 0=detail, 1=direct, 2=nolink, 3=linkonly
        this.boxWrap = 0;   // 0=off, 1=on — wraps syntax in [..] for imagebox plugin
        this.caption = '';

        // UI option definitions
        this.alignOpts = ['None', 'Left', 'Center', 'Right'];
        this.sizeOpts  = ['Original', '200', '400', '600', 'Custom'];
        this.linkOpts  = ['Detail', 'Direct', 'No link', 'Link only'];
        this.boxOpts   = ['Off', 'On'];

        // Active section for Tab navigation
        // 0=align, 1=size, 2=link, 3=box, 4=caption, 5=insert
        this.activeSection = 0;
        this.sectionCount = 6;
    }

    InsertDialog.prototype.open = function () {
        var self = this;

        this.overlay = el('div', { className: 'ins-overlay' });
        var backdrop = el('div', { className: 'ins-backdrop', onClick: function () { self.cancel(); } });
        this.overlay.appendChild(backdrop);

        var dlg = el('div', { className: 'ins-dialog' });
        applyThemeToElement(dlg);

        // Title
        var titleBar = el('div', { className: 'ins-title' });
        titleBar.innerHTML = '<span class="ins-title-text">Insert: ' + esc(this.file.name) + '</span>';
        dlg.appendChild(titleBar);

        // Preview (small thumbnail for images)
        if (this.file.isImage) {
            var previewRow = el('div', { className: 'ins-preview' });
            var imgSrc = this.file.url || this.file.thumbUrl;
            if (imgSrc) {
                var thumb = el('img', { src: imgSrc, alt: escAttr(this.file.name), className: 'ins-thumb' });
                // Fallback if the URL fails
                thumb.onerror = function () {
                    this.style.display = 'none';
                };
                previewRow.appendChild(thumb);
            }
            var metaSpan = el('span', { className: 'ins-file-meta' });
            var parts = [this.file.ext.toUpperCase(), formatSize(this.file.size)];
            if (this.file.width && this.file.height) parts.push(this.file.width + '\u00D7' + this.file.height);
            metaSpan.textContent = parts.join(' \u2502 ');
            previewRow.appendChild(metaSpan);
            dlg.appendChild(previewRow);
        }

        // Sections container
        var body = el('div', { className: 'ins-body' });

        // Alignment
        this.alignEl = this.buildOptionRow(body, 'Align', this.alignOpts, this.align, 0, function (idx) {
            self.align = idx; self.updateSyntax();
        });

        // Size
        this.sizeEl = this.buildOptionRow(body, 'Size', this.sizeOpts, this.sizeIdx, 1, function (idx) {
            self.sizeIdx = idx;
            self.customRow.style.display = idx === 4 ? 'flex' : 'none';
            if (idx === 4) self.widthInput.focus();
            self.updateSyntax();
        });

        // Custom size row
        this.customRow = el('div', { className: 'ins-custom-size', style: 'display:none' });
        this.widthInput = el('input', { type: 'number', className: 'ins-size-input', placeholder: 'W', min: '1' });
        this.heightInput = el('input', { type: 'number', className: 'ins-size-input', placeholder: 'H', min: '1' });
        this.customRow.appendChild(el('span', { className: 'ins-label' }, '  '));
        this.customRow.appendChild(this.widthInput);
        this.customRow.appendChild(el('span', {}, ' \u00D7 '));
        this.customRow.appendChild(this.heightInput);
        this.widthInput.addEventListener('input', function () { self.customW = self.widthInput.value; self.updateSyntax(); });
        this.heightInput.addEventListener('input', function () { self.customH = self.heightInput.value; self.updateSyntax(); });
        body.appendChild(this.customRow);

        // Linking
        this.linkEl = this.buildOptionRow(body, 'Link', this.linkOpts, this.linkIdx, 2, function (idx) {
            self.linkIdx = idx; self.updateSyntax();
        });

        // Box wrap (imagebox plugin: [{{..}}])
        this.boxEl = this.buildOptionRow(body, 'Box', this.boxOpts, this.boxWrap, 3, function (idx) {
            self.boxWrap = idx; self.updateSyntax();
        });

        // Caption
        var captionRow = el('div', { className: 'ins-row', 'data-section': 4 });
        captionRow.appendChild(el('span', { className: 'ins-label' }, 'Caption'));
        this.captionInput = el('input', { type: 'text', className: 'ins-caption-input', placeholder: 'optional title/alt text' });
        this.captionInput.addEventListener('input', function () { self.caption = self.captionInput.value; self.updateSyntax(); });
        this.captionInput.addEventListener('focus', function () { self.activeSection = 4; self.updateHighlight(); });
        captionRow.appendChild(this.captionInput);
        body.appendChild(captionRow);

        dlg.appendChild(body);

        // Syntax preview
        this.syntaxEl = el('div', { className: 'ins-syntax' });
        dlg.appendChild(this.syntaxEl);

        // Action buttons
        var actions = el('div', { className: 'ins-actions' });
        this.insertBtn = el('button', { className: 'ins-btn ins-btn-insert', onClick: function () { self.doInsert(); } }, 'Insert  [Enter]');
        this.cancelBtn = el('button', { className: 'ins-btn', onClick: function () { self.cancel(); } }, 'Cancel  [Esc]');
        actions.appendChild(this.cancelBtn);
        actions.appendChild(this.insertBtn);
        dlg.appendChild(actions);

        // Keyboard hint
        dlg.appendChild(el('div', { className: 'ins-hint' }, 'Tab:section  \u2190\u2192:option  1-4:quick  Enter:insert  Esc:cancel'));

        this.overlay.appendChild(dlg);
        document.body.appendChild(this.overlay);

        this._onKey = function (e) { self.handleKey(e); };
        document.addEventListener('keydown', this._onKey);

        this.updateSyntax();
        this.updateHighlight();
    };

    /** Build a horizontal option selector row */
    InsertDialog.prototype.buildOptionRow = function (parent, label, opts, activeIdx, sectionIdx, onChange) {
        var self = this;
        var row = el('div', { className: 'ins-row', 'data-section': sectionIdx });
        row.appendChild(el('span', { className: 'ins-label' }, label));

        var group = el('div', { className: 'ins-opt-group' });
        opts.forEach(function (opt, i) {
            var btn = el('span', {
                className: 'ins-opt' + (i === activeIdx ? ' ins-opt-active' : ''),
                'data-idx': i,
                onClick: function () {
                    self.activeSection = sectionIdx;
                    self.selectInGroup(group, i);
                    onChange(i);
                    self.updateHighlight();
                }
            }, opt);
            group.appendChild(btn);
        });

        row.appendChild(group);
        parent.appendChild(row);
        return group;
    };

    /** Select an option within a group by index */
    InsertDialog.prototype.selectInGroup = function (group, idx) {
        var opts = group.querySelectorAll('.ins-opt');
        for (var i = 0; i < opts.length; i++) {
            opts[i].classList.toggle('ins-opt-active', i === idx);
        }
    };

    /** Get the currently active group element for the active section */
    InsertDialog.prototype.getActiveGroup = function () {
        switch (this.activeSection) {
            case 0: return this.alignEl;
            case 1: return this.sizeEl;
            case 2: return this.linkEl;
            case 3: return this.boxEl;
            default: return null;
        }
    };

    /** Get/set the selected index for the active section */
    InsertDialog.prototype.getActiveIdx = function () {
        switch (this.activeSection) {
            case 0: return this.align;
            case 1: return this.sizeIdx;
            case 2: return this.linkIdx;
            case 3: return this.boxWrap;
            default: return 0;
        }
    };
    InsertDialog.prototype.setActiveIdx = function (idx) {
        switch (this.activeSection) {
            case 0: this.align = idx; break;
            case 1:
                this.sizeIdx = idx;
                this.customRow.style.display = idx === 4 ? 'flex' : 'none';
                break;
            case 2: this.linkIdx = idx; break;
            case 3: this.boxWrap = idx; break;
        }
        var group = this.getActiveGroup();
        if (group) this.selectInGroup(group, idx);
        this.updateSyntax();
    };

    InsertDialog.prototype.getActiveOptCount = function () {
        switch (this.activeSection) {
            case 0: return this.alignOpts.length;
            case 1: return this.sizeOpts.length;
            case 2: return this.linkOpts.length;
            case 3: return this.boxOpts.length;
            default: return 0;
        }
    };

    /** Highlight the active section row */
    InsertDialog.prototype.updateHighlight = function () {
        var rows = this.overlay.querySelectorAll('.ins-row');
        for (var i = 0; i < rows.length; i++) {
            rows[i].classList.toggle('ins-row-active', parseInt(rows[i].getAttribute('data-section')) === this.activeSection);
        }
        // Highlight insert button when on section 5
        this.insertBtn.classList.toggle('ins-btn-focused', this.activeSection === 5);
    };

    /** Build the DokuWiki syntax string */
    InsertDialog.prototype.buildSyntax = function () {
        // Prepend : for absolute namespace path (DokuWiki convention)
        var id = this.file.id;
        if (id.charAt(0) !== ':') id = ':' + id;
        var params = [];

        // Size
        if (this.sizeIdx >= 1 && this.sizeIdx <= 3) {
            params.push(['200', '400', '600'][this.sizeIdx - 1]);
        } else if (this.sizeIdx === 4) {
            var w = parseInt(this.customW) || 0;
            var h = parseInt(this.customH) || 0;
            if (w > 0 && h > 0) params.push(w + 'x' + h);
            else if (w > 0) params.push(String(w));
        }

        // Linking
        if (this.linkIdx === 1) params.push('direct');
        else if (this.linkIdx === 2) params.push('nolink');
        else if (this.linkIdx === 3) params.push('linkonly');

        // Build inner part: id?params|caption
        var inner = id;
        if (params.length) inner += '?' + params.join('&');
        if (this.caption) inner += '|' + this.caption;

        // Alignment via spacing
        var pre = '', post = '';
        if (this.align === 1) post = ' ';       // left: space after
        else if (this.align === 2) { pre = ' '; post = ' '; } // center
        else if (this.align === 3) pre = ' ';    // right: space before

        var syntax = '{{' + pre + inner + post + '}}';

        // Imagebox plugin: wrap in [..] for Wikipedia-style figure box
        if (this.boxWrap === 1) {
            syntax = '[' + syntax + ']';
        }

        return syntax;
    };

    InsertDialog.prototype.updateSyntax = function () {
        this.syntaxEl.textContent = this.buildSyntax();
    };

    InsertDialog.prototype.doInsert = function () {
        var syntax = this.buildSyntax();
        this.destroy();
        if (this.onInsert) this.onInsert(syntax);
    };

    InsertDialog.prototype.cancel = function () {
        this.destroy();
        if (this.onCancel) this.onCancel();
    };

    InsertDialog.prototype.destroy = function () {
        if (this._onKey) document.removeEventListener('keydown', this._onKey);
        if (this.overlay) this.overlay.remove();
        this.overlay = null;
    };

    InsertDialog.prototype.handleKey = function (e) {
        var ae = document.activeElement;
        // Let text inputs handle their own keys (except Tab, Enter, Escape)
        var inTextInput = (ae === this.captionInput || ae === this.widthInput || ae === this.heightInput);
        if (inTextInput && e.key !== 'Tab' && e.key !== 'Enter' && e.key !== 'Escape') return;

        e.preventDefault();
        e.stopImmediatePropagation();

        switch (e.key) {
            case 'Escape':
                this.cancel();
                break;
            case 'Enter':
                this.doInsert();
                break;
            case 'Tab':
                if (e.shiftKey) {
                    this.activeSection = (this.activeSection - 1 + this.sectionCount) % this.sectionCount;
                } else {
                    this.activeSection = (this.activeSection + 1) % this.sectionCount;
                }
                this.updateHighlight();
                // Focus caption input when on section 4
                if (this.activeSection === 4) this.captionInput.focus();
                else if (ae !== document.body) ae.blur();
                break;
            case 'ArrowLeft':
            case 'h':
                if (this.activeSection <= 3) {
                    var idx = this.getActiveIdx();
                    if (idx > 0) this.setActiveIdx(idx - 1);
                }
                break;
            case 'ArrowRight':
            case 'l':
                if (this.activeSection <= 3) {
                    var idx2 = this.getActiveIdx();
                    if (idx2 < this.getActiveOptCount() - 1) this.setActiveIdx(idx2 + 1);
                }
                break;
            case '1': case '2': case '3': case '4': case '5':
                var num = parseInt(e.key) - 1;
                if (this.activeSection <= 3 && num < this.getActiveOptCount()) {
                    this.setActiveIdx(num);
                }
                break;
            case 'j': case 'ArrowDown':
                this.activeSection = Math.min(this.activeSection + 1, this.sectionCount - 1);
                this.updateHighlight();
                if (this.activeSection === 4) this.captionInput.focus();
                break;
            case 'k': case 'ArrowUp':
                this.activeSection = Math.max(this.activeSection - 1, 0);
                this.updateHighlight();
                if (this.activeSection === 4) this.captionInput.focus();
                else if (ae !== document.body) ae.blur();
                break;
        }
    };

    // ════════════════════════════════════════════════════════════════
    //  HOOKS
    // ════════════════════════════════════════════════════════════════
    function getCurrentNs(){return typeof JSINFO!=='undefined'&&JSINFO.namespace?JSINFO.namespace:'';}
    function openMediaPlus(edid){
        if(!isReady()){console.warn('[MediaPlus] Config not loaded');return false;}
        var ns=getCurrentNs(),ta=edid?document.getElementById(edid):null;
        var r=new Ranger({isPopup:true,startNs:ns,
            insertCallback:ta?function(syntax){insertAtCaretById(edid,syntax);}:null});
        r.openPopup();return true;
    }
    function hookWindowOpen(){
        var orig=window.open;
        window.open=function(){
            var url=arguments[0]||'';
            if(typeof url==='string'&&url.indexOf('mediamanager.php')!==-1){
                var edid='wiki__text',m=url.match(/[?&]edid=([^&]+)/);
                if(m)edid=decodeURIComponent(m[1]);
                if(openMediaPlus(edid))return{closed:false,close:function(){}};
            }
            return orig.apply(this,arguments);
        };
    }
    function hookDOM(){
        function patchTb(){
            if(typeof window.tb_mediapopup!=='function')return false;
            if(window.tb_mediapopup._mp)return true;
            var orig=window.tb_mediapopup;
            window.tb_mediapopup=function(btn,props,edid){
                if(!openMediaPlus(edid||'wiki__text'))return orig.call(this,btn,props,edid);return false;
            };
            window.tb_mediapopup._mp=true;return true;
        }
        if(!patchTb()){setTimeout(patchTb,0);setTimeout(patchTb,200);setTimeout(patchTb,1000);setTimeout(patchTb,3000);}
        document.addEventListener('click',function(e){
            var t=e.target.closest('a[href*="mediamanager.php"],button[class*="mediaselect"],[onclick*="mediamanager"]');
            if(!t)return;var edid='wiki__text',oc=t.getAttribute('onclick')||'',m=oc.match(/['"](wiki__text|[\w]+)['"]/);
            if(m)edid=m[1];if(openMediaPlus(edid)){e.preventDefault();e.stopPropagation();e.stopImmediatePropagation();}
        },true);
        if(typeof jQuery!=='undefined')jQuery(function($){
            $(document).on('click.mediaplus','#tool__bar .toolbutton',function(e){
                var oc=$(this).attr('onclick')||'',ti=($(this).attr('title')||'').toLowerCase();
                if(oc.indexOf('mediamanager')!==-1||oc.indexOf('tb_mediapopup')!==-1||ti.indexOf('media')!==-1){
                    e.preventDefault();e.stopImmediatePropagation();$(this).removeAttr('onclick');openMediaPlus('wiki__text');return false;}
            });
        });
        // Full-page mount
        var fp=document.getElementById('mediaplus-fullpage');
        if(fp&&isReady()){var r=new Ranger({isPopup:false,startNs:fp.getAttribute('data-ns')||''});r.mount(fp);}
    }
    function insertAtCaretById(id,text){
        var t=document.getElementById(id);if(!t)return;
        if(typeof window.insertAtCarret==='function'){window.insertAtCarret(id,text);}
        else if(t.selectionStart!==undefined){var s=t.selectionStart,e=t.selectionEnd;t.value=t.value.substring(0,s)+text+t.value.substring(e);t.selectionStart=t.selectionEnd=s+text.length;t.focus();}
    }
    window.MediaPlusOpen=function(ns){if(!isReady())return;var r=new Ranger({isPopup:true,startNs:ns||''});r.openPopup();};

    hookWindowOpen();
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){
        console.log('[MediaPlus] v2.22.1 loaded. Config present:', !!window.MEDIAPLUS_CONF);
        hookDOM();
    });
    else { console.log('[MediaPlus] v2.22.1 loaded. Config present:', !!window.MEDIAPLUS_CONF); hookDOM(); }
})();
