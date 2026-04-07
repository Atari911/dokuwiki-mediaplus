<?php
/**
 * DokuWiki Plugin MediaPlus (Action Component)
 *
 * Replaces the default media manager with an enhanced version.
 *
 * @license GPL 2 http://www.gnu.org/licenses/gpl-2.0.html
 * @author  Justin
 * @version 2.22.1
 */

use dokuwiki\Extension\ActionPlugin;
use dokuwiki\Extension\EventHandler;
use dokuwiki\Extension\Event;

class action_plugin_mediaplus extends ActionPlugin {

    const VERSION = '2.22.1';

    /**
     * Register event handlers
     */
    public function register(EventHandler $controller) {
        $controller->register_hook('TPL_METAHEADER_OUTPUT', 'BEFORE', $this, 'handleMeta');
        $controller->register_hook('AJAX_CALL_UNKNOWN', 'BEFORE', $this, 'handleAjax');
        $controller->register_hook('TPL_ACT_RENDER', 'BEFORE', $this, 'handleMediaPage');
        $controller->register_hook('ACTION_ACT_PREPROCESS', 'BEFORE', $this, 'handleTokenDownload');
    }

    /**
     * Replace the full-page media manager (do=media) with MediaPlus
     */
    public function handleMediaPage(Event $event, $param) {
        global $ACT, $NS, $INFO;

        if ($ACT !== 'media') return;
        if (empty($INFO['userinfo']) && empty($_SERVER['REMOTE_USER'])) return;

        // Prevent the default media manager from rendering
        $event->preventDefault();

        $ns = isset($NS) ? cleanID($NS) : '';
        $escapedNs = htmlspecialchars($ns, ENT_QUOTES, 'UTF-8');

        // Output a container that the JS will pick up
        echo '<div id="mediaplus-fullpage" data-ns="' . $escapedNs . '"></div>';
    }

    /**
     * Inject plugin configuration and language strings into page head
     */
    public function handleMeta(Event $event, $param) {
        global $INFO, $conf;

        // Only load for logged-in users
        if (empty($INFO['userinfo']) && empty($_SERVER['REMOTE_USER'])) return;

        // Build language strings for JS
        $jsLang = array();
        $langKeys = array(
            'title', 'btn_upload', 'btn_newfolder', 'btn_search', 'btn_close',
            'btn_select', 'btn_cancel', 'btn_apply', 'btn_save', 'btn_delete',
            'btn_rename', 'btn_move', 'btn_download', 'btn_insert', 'btn_edit_image',
            'btn_view_usage', 'btn_select_all', 'btn_deselect_all',
            'view_grid', 'view_list',
            'upload_title', 'upload_dragdrop', 'upload_progress', 'upload_success',
            'upload_error', 'upload_overwrite', 'upload_conflict',
            'tree_root', 'tree_loading', 'tree_empty', 'tree_newfolder',
            'file_name', 'file_size', 'file_date', 'file_type', 'file_dimensions',
            'file_usage', 'file_no_usage',
            'search_placeholder', 'filter_all', 'filter_images', 'filter_documents',
            'filter_media', 'filter_archives', 'filter_by_date', 'filter_by_size',
            'sort_name', 'sort_date', 'sort_size', 'sort_asc', 'sort_desc',
            'batch_selected', 'batch_delete', 'batch_move', 'batch_confirm_del',
            'batch_move_to', 'batch_success', 'batch_partial',
            'editor_title', 'editor_crop', 'editor_resize', 'editor_rotate',
            'editor_rotate_cw', 'editor_rotate_ccw', 'editor_flip_h', 'editor_flip_v',
            'editor_width', 'editor_height', 'editor_lock_ratio',
            'editor_save_as', 'editor_overwrite', 'editor_reset',
            'lightbox_prev', 'lightbox_next', 'lightbox_of',
            'usage_title', 'usage_scanning', 'usage_found', 'usage_none',
            'rename_title', 'rename_prompt', 'move_title', 'move_prompt',
            'error_permission', 'error_notfound', 'error_upload', 'error_delete',
            'error_rename', 'error_move', 'error_ajax', 'error_invalid', 'error_filetype',
            'confirm_delete', 'confirm_overwrite', 'version',
            'rev_title', 'rev_current', 'rev_none', 'rev_hint'
        );
        foreach ($langKeys as $key) {
            $jsLang[$key] = $this->getLang($key);
        }

        // Build config for JS
        $jsConf = array(
            'defaultView'   => $this->getConf('default_view'),
            'gridColumns'   => (int)$this->getConf('grid_columns'),
            'thumbSize'     => (int)$this->getConf('thumb_size'),
            'uploadMaxsize' => (int)$this->getConf('upload_maxsize'),
            'enableEditor'  => (bool)$this->getConf('enable_editor'),
            'enableUsage'   => (bool)$this->getConf('enable_usage'),
            'enableBatch'   => (bool)$this->getConf('enable_batch'),
            'defaultTheme'  => $this->getConf('default_theme') ?: 'tokyo',
            'externalEditor' => $this->getConf('external_editor') ?: '',
            'sectok'        => getSecurityToken(),
            'dokuBase'      => DOKU_BASE,
            'maxUpload'     => (int)$this->getConf('upload_maxsize') ?: $this->getPhpUploadMaxSize(),
            'phpMaxUpload'  => $this->getPhpUploadMaxSize(),
        );

        // Inject as inline script
        $json_lang = json_encode($jsLang, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);
        $json_conf = json_encode($jsConf, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);

        $event->data['script'][] = array(
            'type'    => 'text/javascript',
            '_data'   => "window.MEDIAPLUS_LANG = {$json_lang}; window.MEDIAPLUS_CONF = {$json_conf};",
        );
    }

    /**
     * Handle AJAX calls
     */
    public function handleAjax(Event $event, $param) {
        $call = $event->data;
        if (strpos($call, 'plugin_mediaplus_') !== 0) return;

        $event->preventDefault();
        $event->stopPropagation();

        global $INPUT;

        // Verify security token for write operations
        $action = substr($call, strlen('plugin_mediaplus_'));
        $writeActions = array('upload', 'chunk_upload', 'delete', 'rename', 'rename_ns', 'move', 'save_edit', 'newfolder', 'del_revision', 'restore_revision', 'scrape_upload', 'relink', 'zip_extract');

        if (in_array($action, $writeActions)) {
            if (!checkSecurityToken()) {
                $this->ajaxError(403, 'Security token mismatch');
                return;
            }
        }

        switch ($action) {
            case 'list':
                $this->ajaxList();
                break;
            case 'tree':
                $this->ajaxTree();
                break;
            case 'upload':
                $this->ajaxUpload();
                break;
            case 'chunk_upload':
                $this->ajaxChunkUpload();
                break;
            case 'delete':
                $this->ajaxDelete();
                break;
            case 'rename':
                $this->ajaxRename();
                break;
            case 'rename_ns':
                $this->ajaxRenameNs();
                break;
            case 'move':
                $this->ajaxMove();
                break;
            case 'search':
                $this->ajaxSearch();
                break;
            case 'usage':
                $this->ajaxUsage();
                break;
            case 'fileinfo':
                $this->ajaxFileInfo();
                break;
            case 'save_edit':
                $this->ajaxSaveEdit();
                break;
            case 'newfolder':
                $this->ajaxNewFolder();
                break;
            case 'dl_token':
                $this->ajaxDlToken();
                break;
            case 'batch_dl_token':
                $this->ajaxBatchDlToken();
                break;
            case 'scrape':
                $this->ajaxScrape();
                break;
            case 'scrape_upload':
                $this->ajaxScrapeUpload();
                break;
            case 'server_info':
                $this->ajaxServerInfo();
                break;
            case 'zip_list':
                $this->ajaxZipList();
                break;
            case 'zip_extract':
                $this->ajaxZipExtract();
                break;
            case 'zip_file':
                $this->ajaxZipFile();
                break;
            case 'relink':
                $this->ajaxRelink();
                break;
            case 'revisions':
                $this->ajaxRevisions();
                break;
            case 'del_revision':
                $this->ajaxDelRevision();
                break;
            case 'restore_revision':
                $this->ajaxRestoreRevision();
                break;
            default:
                $this->ajaxError(400, 'Unknown action');
        }
    }

    /**
     * List files in a namespace
     */
    protected function ajaxList() {
        global $INPUT, $conf;

        $ns = cleanID($INPUT->str('ns'));
        $sort = $INPUT->str('sort', 'name');
        $order = $INPUT->str('order', 'asc');
        $filter = $INPUT->str('filter', '');

        // Check read permission
        if (auth_quickaclcheck($ns . ':*') < AUTH_READ) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        $dir = utf8_encodeFN(str_replace(':', '/', $ns));
        $mediaDir = $conf['mediadir'] . '/' . $dir;

        $files = array();
        $dirs = array();

        if (is_dir($mediaDir)) {
            $entries = scandir($mediaDir);
            foreach ($entries as $entry) {
                if ($entry[0] === '.') continue;
                $path = $mediaDir . '/' . $entry;
                $id = $ns ? $ns . ':' . utf8_decodeFN($entry) : utf8_decodeFN($entry);

                if (is_dir($path)) {
                    $dirs[] = array(
                        'id'   => $id,
                        'name' => utf8_decodeFN($entry),
                        'type' => 'dir',
                    );
                } else {
                    if (auth_quickaclcheck($id) < AUTH_READ) continue;

                    $fileInfo = $this->buildFileInfo($id, $path);
                    if (!$fileInfo) continue;

                    // Apply type filter
                    if ($filter && !$this->matchFilter($fileInfo, $filter)) continue;

                    $files[] = $fileInfo;
                }
            }
        }

        // Sort files
        usort($files, function($a, $b) use ($sort, $order) {
            $cmp = 0;
            switch ($sort) {
                case 'size':
                    $cmp = $a['size'] - $b['size'];
                    break;
                case 'date':
                    $cmp = $a['mtime'] - $b['mtime'];
                    break;
                case 'name':
                default:
                    $cmp = strcasecmp($a['name'], $b['name']);
            }
            return $order === 'desc' ? -$cmp : $cmp;
        });

        // Sort dirs alphabetically
        usort($dirs, function($a, $b) {
            return strcasecmp($a['name'], $b['name']);
        });

        $this->ajaxSuccess(array(
            'ns'    => $ns,
            'dirs'  => $dirs,
            'files' => $files,
        ));
    }

    /**
     * Build file info array
     */
    protected function buildFileInfo($id, $path = null) {
        if (!$path) {
            $path = mediaFN($id);
        }
        if (!file_exists($path)) return null;

        $stat = stat($path);
        $name = noNS($id);
        $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
        $isImage = in_array($ext, array('jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'avif', 'heic', 'heif', 'tiff', 'tif', 'ico'));

        $info = array(
            'id'       => $id,
            'name'     => $name,
            'ext'      => $ext,
            'size'     => $stat['size'],
            'mtime'    => $stat['mtime'],
            'isImage'  => $isImage,
            'mime'     => mimetype($name, true)[1] ?? 'application/octet-stream',
            'writable' => auth_quickaclcheck($id) >= AUTH_DELETE,
            'thumbUrl' => $isImage ? ml($id, array('w' => $this->getConf('thumb_size'), 'h' => $this->getConf('thumb_size')), true, '&', false) : '',
            'url'      => ml($id, '', true, '&', false),
            'mediaId'  => $id,
        );

        // Add dimensions for images (skip formats PHP can't read)
        if ($isImage && !in_array($ext, array('svg', 'heic', 'heif'))) {
            $imgSize = @getimagesize($path);
            if ($imgSize) {
                $info['width'] = $imgSize[0];
                $info['height'] = $imgSize[1];
            }
        }

        return $info;
    }

    /**
     * Match file against filter type
     */
    protected function matchFilter($fileInfo, $filter) {
        $ext = $fileInfo['ext'];
        switch ($filter) {
            case 'images':
                return $fileInfo['isImage'];
            case 'documents':
                return in_array($ext, array('pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'rtf', 'odt', 'ods', 'odp', 'csv'));
            case 'media':
                return in_array($ext, array('mp3', 'mp4', 'ogg', 'wav', 'webm', 'avi', 'mov', 'flv', 'mkv', 'flac', 'aac'));
            case 'archives':
                return in_array($ext, array('zip', 'tar', 'gz', 'bz2', 'rar', '7z', 'xz'));
            default:
                return true;
        }
    }

    /**
     * Get folder tree structure
     */
    protected function ajaxTree() {
        global $INPUT, $conf;

        $ns = cleanID($INPUT->str('ns', ''));
        $tree = $this->buildTree($ns, $conf['mediadir']);
        $this->ajaxSuccess(array('tree' => $tree));
    }

    /**
     * Recursively build folder tree
     */
    protected function buildTree($ns, $baseDir, $depth = 0) {
        if ($depth > 10) return array(); // Prevent runaway recursion

        $dir = $baseDir;
        if ($ns) {
            $dir .= '/' . utf8_encodeFN(str_replace(':', '/', $ns));
        }

        $result = array();
        if (!is_dir($dir)) return $result;

        $entries = scandir($dir);
        foreach ($entries as $entry) {
            if ($entry[0] === '.') continue;
            $path = $dir . '/' . $entry;
            if (!is_dir($path)) continue;

            $childNs = $ns ? $ns . ':' . utf8_decodeFN($entry) : utf8_decodeFN($entry);

            if (auth_quickaclcheck($childNs . ':*') < AUTH_READ) continue;

            $node = array(
                'id'       => $childNs,
                'name'     => utf8_decodeFN($entry),
                'children' => $this->buildTree($childNs, $baseDir, $depth + 1),
            );
            $result[] = $node;
        }

        usort($result, function($a, $b) {
            return strcasecmp($a['name'], $b['name']);
        });

        return $result;
    }

    /**
     * Handle file upload
     */
    protected function ajaxUpload() {
        global $INPUT, $conf;

        // Extend limits for large file uploads
        @set_time_limit(0);
        @ini_set('max_execution_time', 0);
        if ((int)str_replace('M', '', ini_get('memory_limit')) < 512) {
            @ini_set('memory_limit', '512M');
        }

        $ns = cleanID($INPUT->str('ns'));
        $overwrite = $INPUT->bool('overwrite');

        if (auth_quickaclcheck($ns . ':*') < AUTH_UPLOAD) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        if (!isset($_FILES['upload'])) {
            $this->ajaxError(400, $this->getLang('error_upload') . ' (no file data received)');
            return;
        }

        $results = array();
        $fileData = $_FILES['upload'];

        // Handle both single and multiple file uploads
        $isMulti = is_array($fileData['name']);
        $count = $isMulti ? count($fileData['name']) : 1;

        for ($i = 0; $i < $count; $i++) {
            $name     = $isMulti ? $fileData['name'][$i]     : $fileData['name'];
            $tmp      = $isMulti ? $fileData['tmp_name'][$i] : $fileData['tmp_name'];
            $size     = $isMulti ? $fileData['size'][$i]     : $fileData['size'];
            $error    = $isMulti ? $fileData['error'][$i]    : $fileData['error'];
            $mimeType = $isMulti ? $fileData['type'][$i]     : $fileData['type'];

            if ($error !== UPLOAD_ERR_OK) {
                $phpErrors = array(
                    UPLOAD_ERR_INI_SIZE   => 'File exceeds server upload_max_filesize',
                    UPLOAD_ERR_FORM_SIZE  => 'File exceeds form MAX_FILE_SIZE',
                    UPLOAD_ERR_PARTIAL    => 'File was only partially uploaded',
                    UPLOAD_ERR_NO_FILE    => 'No file was uploaded',
                    UPLOAD_ERR_NO_TMP_DIR => 'Server missing temp folder',
                    UPLOAD_ERR_CANT_WRITE => 'Server failed to write to disk',
                    UPLOAD_ERR_EXTENSION  => 'Upload stopped by PHP extension',
                );
                $errMsg = isset($phpErrors[$error]) ? $phpErrors[$error] : ('PHP upload error code: ' . $error);
                $results[] = array('name' => $name, 'success' => false, 'error' => $errMsg);
                continue;
            }

            if (!is_uploaded_file($tmp)) {
                $results[] = array('name' => $name, 'success' => false, 'error' => 'Invalid upload');
                continue;
            }

            // Build a clean media ID preserving extension
            $cleanName = noNS(cleanID($ns . ':' . $name, false, true));
            if (empty($cleanName)) {
                // Fallback: sanitize manually
                $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
                $base = cleanID(pathinfo($name, PATHINFO_FILENAME));
                $cleanName = $base . ($ext ? '.' . $ext : '');
            }
            if (empty($cleanName)) {
                $results[] = array('name' => $name, 'success' => false, 'error' => $this->getLang('error_invalid'));
                continue;
            }

            $id = $ns ? $ns . ':' . $cleanName : $cleanName;

            // Check mime type via DokuWiki's allowed list
            list($ext, $mime) = mimetype($cleanName, true);
            if (!$mime || $mime === 'application/octet-stream') {
                // Use the browser-provided mime as fallback
                $mime = $mimeType ?: 'application/octet-stream';
            }

            $target = mediaFN($id);

            // Check overwrite
            if (file_exists($target) && !$overwrite) {
                $results[] = array('name' => $name, 'success' => false, 'error' => $this->getLang('confirm_overwrite'));
                continue;
            }

            // Check permissions for overwrite specifically
            if (file_exists($target) && auth_quickaclcheck($id) < AUTH_DELETE) {
                $results[] = array('name' => $name, 'success' => false, 'error' => $this->getLang('error_permission'));
                continue;
            }

            // Save the file using DokuWiki's io_saveFile for reliable
            // atomic writes with proper locking and permissions.
            $saved = false;
            $saveError = '';

            $srcSize = filesize($tmp);
            $content = file_get_contents($tmp);

            if ($content === false) {
                $saveError = 'Failed to read uploaded file';
            } elseif (strlen($content) !== $srcSize) {
                $saveError = 'Upload read mismatch (expected ' . $srcSize . ' bytes, got ' . strlen($content) . ')';
            } else {
                io_makeFileDir($target);

                if (function_exists('io_saveFile')) {
                    // io_saveFile handles atomic write, locking, permissions
                    $ok = io_saveFile($target, $content);
                } else {
                    // Fallback
                    $ok = (file_put_contents($target, $content) === strlen($content));
                }

                if ($ok && file_exists($target)) {
                    // Verify saved file integrity
                    $dstSize = filesize($target);
                    clearstatcache(true, $target);
                    $dstSize = filesize($target);

                    if ($dstSize === $srcSize) {
                        $saved = true;
                        // Set permissions if configured
                        if (!empty($conf['fperm'])) {
                            @chmod($target, $conf['fperm']);
                        }
                        // Add to media changelog
                        if (function_exists('addMediaLogEntry')) {
                            $ct = $overwrite ? DOKU_CHANGE_TYPE_EDIT : DOKU_CHANGE_TYPE_CREATE;
                            @addMediaLogEntry(time(), $id, $ct);
                        }
                    } else {
                        $saveError = 'File size mismatch after save (expected ' . $srcSize . ', got ' . $dstSize . ')';
                        @unlink($target);
                    }
                } else {
                    $saveError = 'Failed to write file (check permissions on ' . dirname($target) . ')';
                }
            }

            if ($saved) {
                $fileInfo = $this->buildFileInfo($id);
                $results[] = array('name' => $name, 'success' => true, 'file' => $fileInfo);
            } else {
                $results[] = array('name' => $name, 'success' => false, 'error' => $saveError ?: $this->getLang('error_upload'));
            }
        }

        $this->ajaxSuccess(array('results' => $results));
    }

    /**
     * Chunked upload — receives one chunk at a time, appends to temp file.
     * When is_last=1, finalizes the file to the DokuWiki media location.
     * Chunk size is controlled client-side (typically 2 MB).
     */
    protected function ajaxChunkUpload() {
        global $INPUT, $conf;

        @set_time_limit(120);

        $uploadId  = $INPUT->str('upload_id');
        $ns        = cleanID($INPUT->str('ns'));
        $name      = $INPUT->str('name');
        $offset    = (int)$INPUT->int('offset');
        $totalSize = (int)$INPUT->int('total_size');
        $isLast    = $INPUT->bool('is_last');

        if (!$uploadId || !$name) {
            $this->ajaxError(400, 'Missing upload_id or name');
            return;
        }

        if (auth_quickaclcheck($ns . ':*') < AUTH_UPLOAD) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        if (!isset($_FILES['chunk']) || $_FILES['chunk']['error'] !== UPLOAD_ERR_OK) {
            $errCode = isset($_FILES['chunk']) ? $_FILES['chunk']['error'] : -1;
            $this->ajaxError(400, 'Chunk upload error (code ' . $errCode . ')');
            return;
        }

        // Temp directory for chunks
        $tmpDir = $conf['tmpdir'] . '/mediaplus_chunks';
        if (!is_dir($tmpDir)) io_mkdir_p($tmpDir);

        $tmpFile = $tmpDir . '/' . preg_replace('/[^a-zA-Z0-9_\-]/', '_', $uploadId) . '.tmp';
        $chunkData = file_get_contents($_FILES['chunk']['tmp_name']);

        if ($chunkData === false) {
            $this->ajaxError(500, 'Failed to read chunk data');
            return;
        }

        // Append chunk to temp file
        if ($offset === 0) {
            // First chunk — create/overwrite
            $written = file_put_contents($tmpFile, $chunkData);
        } else {
            // Subsequent chunks — append
            $written = file_put_contents($tmpFile, $chunkData, FILE_APPEND);
        }

        if ($written === false) {
            $this->ajaxError(500, 'Failed to write chunk');
            return;
        }

        $newOffset = $offset + strlen($chunkData);

        // Not the last chunk — return progress
        if (!$isLast) {
            $this->ajaxSuccess(array(
                'offset'   => $newOffset,
                'received' => strlen($chunkData),
            ));
            return;
        }

        // ── Last chunk — finalize the upload ──
        $actualSize = filesize($tmpFile);

        // Clean the name for DokuWiki
        $cleanName = $name;
        $ext = pathinfo($cleanName, PATHINFO_EXTENSION);
        $base = pathinfo($cleanName, PATHINFO_FILENAME);
        $cleanName = cleanID($base, false, true) . '.' . strtolower($ext);
        $mediaId = $ns ? $ns . ':' . $cleanName : $cleanName;
        $destFile = mediaFN($mediaId);

        io_makeFileDir($destFile);

        // Save old revision if overwriting
        if (file_exists($destFile)) {
            if (function_exists('media_saveOldRevision')) {
                media_saveOldRevision($mediaId);
            }
        }

        // Move temp file to final location
        if (rename($tmpFile, $destFile)) {
            chmod($destFile, 0644);
            // DokuWiki change type
            $changeType = DOKU_CHANGE_TYPE_CREATE;
            if (function_exists('addMediaLogEntry')) {
                addMediaLogEntry(time(), $mediaId, $changeType, 'Uploaded via MediaPlus (chunked)');
            }

            $fileInfo = $this->buildFileInfo($mediaId);
            $this->ajaxSuccess(array(
                'offset'    => $newOffset,
                'finalized' => true,
                'file'      => $fileInfo,
            ));
        } else {
            @unlink($tmpFile);
            $this->ajaxError(500, 'Failed to finalize upload');
        }
    }

    /**
     * Handle file deletion
     */
    protected function ajaxDelete() {
        global $INPUT, $conf;

        $ids = $INPUT->arr('ids');
        if (empty($ids)) {
            $id = $INPUT->str('id');
            if ($id) $ids = array($id);
        }

        $results = array();
        foreach ($ids as $id) {
            $id = cleanID($id);
            if (auth_quickaclcheck($id) < AUTH_DELETE) {
                $results[] = array('id' => $id, 'success' => false, 'error' => $this->getLang('error_permission'));
                continue;
            }

            $file = mediaFN($id);

            // Check if it's a directory (namespace) rather than a file
            $dirPath = $conf['mediadir'] . '/' . utf8_encodeFN(str_replace(':', '/', $id));
            if (is_dir($dirPath)) {
                // Delete directory — must be empty (or contain only empty subdirs)
                $deleted = $this->deleteEmptyDir($dirPath);
                if ($deleted) {
                    $results[] = array('id' => $id, 'success' => true);
                } else {
                    $results[] = array('id' => $id, 'success' => false, 'error' => 'Directory not empty');
                }
                continue;
            }

            if (!file_exists($file)) {
                $results[] = array('id' => $id, 'success' => false, 'error' => $this->getLang('error_notfound'));
                continue;
            }

            $deleted = false;

            // media_delete() returns 0 on success, non-zero on error
            if (function_exists('media_delete')) {
                $res = media_delete($id, auth_quickaclcheck($id));
                $deleted = ($res === 0);
            }

            // Fallback: direct unlink if media_delete failed or doesn't exist
            if (!$deleted && file_exists($file)) {
                $deleted = @unlink($file);
                // Clean up empty parent directories
                if ($deleted) {
                    $dir = dirname($file);
                    while ($dir && $dir !== '.' && @rmdir($dir)) {
                        $dir = dirname($dir);
                    }
                }
            }

            if ($deleted || !file_exists($file)) {
                // Remove old meta/attic if they exist
                $changes = mediaMetaFN($id, '.changes');
                if (file_exists($changes)) @unlink($changes);

                $results[] = array('id' => $id, 'success' => true);
            } else {
                $results[] = array('id' => $id, 'success' => false, 'error' => $this->getLang('error_delete'));
            }
        }

        $this->ajaxSuccess(array('results' => $results));
    }

    /**
     * Recursively delete a directory only if it's empty (no files, only empty subdirs).
     * Returns true if the directory was deleted, false if it contains files.
     */
    protected function deleteEmptyDir($path) {
        if (!is_dir($path)) return false;

        $entries = scandir($path);
        foreach ($entries as $entry) {
            if ($entry === '.' || $entry === '..') continue;
            $child = $path . '/' . $entry;
            if (is_dir($child)) {
                if (!$this->deleteEmptyDir($child)) return false;
            } else {
                // Directory contains a file — not empty
                return false;
            }
        }

        return @rmdir($path);
    }

    /**
     * Handle file rename
     */
    protected function ajaxRename() {
        global $INPUT;

        $id = cleanID($INPUT->str('id'));
        $newName = $INPUT->str('newname');

        if (auth_quickaclcheck($id) < AUTH_DELETE) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        $ns = getNS($id);
        $newId = $ns ? $ns . ':' . cleanID($newName, false, true) : cleanID($newName, false, true);

        if (auth_quickaclcheck($newId) < AUTH_UPLOAD) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        $src = mediaFN($id);
        $dst = mediaFN($newId);

        if (!file_exists($src)) {
            $this->ajaxError(404, $this->getLang('error_notfound'));
            return;
        }

        if (file_exists($dst) && $id !== $newId) {
            $this->ajaxError(409, $this->getLang('confirm_overwrite'));
            return;
        }

        io_makeFileDir($dst);
        if (rename($src, $dst)) {
            // Remove old meta/attic files
            $oldMeta = mediaMetaFN($id, '.changes');
            if (file_exists($oldMeta)) @unlink($oldMeta);

            $fileInfo = $this->buildFileInfo($newId);
            $mappings = array(array('old' => $id, 'new' => $newId));
            $affectedPages = ($id !== $newId) ? $this->countAffectedPages($mappings) : 0;

            $this->ajaxSuccess(array(
                'file'          => $fileInfo,
                'mappings'      => $mappings,
                'affectedPages' => $affectedPages,
            ));
        } else {
            $this->ajaxError(500, $this->getLang('error_rename'));
        }
    }

    /**
     * Rename a namespace (folder) — moves all files from oldNs to newNs.
     */
    protected function ajaxRenameNs() {
        global $INPUT, $conf;

        $oldNs = cleanID($INPUT->str('ns'));
        $newName = $INPUT->str('newname');

        if (!$oldNs || !$newName) {
            $this->ajaxError(400, 'Missing namespace or new name');
            return;
        }

        // Build the new namespace path
        $parts = explode(':', $oldNs);
        array_pop($parts);
        $parentNs = implode(':', $parts);
        $newNsName = cleanID($newName, false, true);
        $newNs = $parentNs ? $parentNs . ':' . $newNsName : $newNsName;

        if ($oldNs === $newNs) {
            $this->ajaxError(400, 'Name unchanged');
            return;
        }

        // Find all files in the old namespace recursively
        $mediaDir = $conf['mediadir'];
        $oldPath = utf8_encodeFN(str_replace(':', '/', $oldNs));
        $fullPath = $mediaDir . '/' . $oldPath;

        if (!is_dir($fullPath)) {
            $this->ajaxError(404, 'Namespace not found');
            return;
        }

        // Recursively collect all media files
        $files = array();
        $this->_collectMediaFiles($fullPath, $oldNs, $files);

        if (empty($files)) {
            $this->ajaxError(400, 'Namespace is empty');
            return;
        }

        // Check permissions on all files
        foreach ($files as $fileId) {
            if (auth_quickaclcheck($fileId) < AUTH_DELETE) {
                $this->ajaxError(403, 'Permission denied for ' . $fileId);
                return;
            }
        }

        // Check upload permission on new namespace
        if (auth_quickaclcheck($newNs . ':*') < AUTH_UPLOAD) {
            $this->ajaxError(403, 'No upload permission for ' . $newNs);
            return;
        }

        // Move all files
        $results = array();
        $mappings = array();
        $moved = 0;

        foreach ($files as $fileId) {
            // Replace the old namespace prefix with the new one
            $suffix = substr($fileId, strlen($oldNs));
            $newId = $newNs . $suffix;

            $src = mediaFN($fileId);
            $dst = mediaFN($newId);

            if (!file_exists($src)) continue;

            io_makeFileDir($dst);
            if (rename($src, $dst)) {
                $mappings[] = array('old' => $fileId, 'new' => $newId);
                $moved++;
            } else {
                $results[] = array('id' => $fileId, 'error' => 'Move failed');
            }
        }

        // Clean up empty directories left behind
        $this->_cleanEmptyDirs($fullPath);

        $affectedPages = !empty($mappings) ? $this->countAffectedPages($mappings) : 0;

        $this->ajaxSuccess(array(
            'moved'         => $moved,
            'failed'        => count($results),
            'oldNs'         => $oldNs,
            'newNs'         => $newNs,
            'mappings'      => $mappings,
            'affectedPages' => $affectedPages,
        ));
    }

    /**
     * Recursively collect all media file IDs under a directory.
     */
    protected function _collectMediaFiles($dir, $ns, &$files) {
        if (!is_dir($dir)) return;
        $entries = scandir($dir);
        foreach ($entries as $entry) {
            if ($entry === '.' || $entry === '..' || $entry[0] === '_') continue;
            $path = $dir . '/' . $entry;
            if (is_dir($path)) {
                $subNs = $ns . ':' . utf8_decodeFN($entry);
                $this->_collectMediaFiles($path, $subNs, $files);
            } else {
                $files[] = $ns . ':' . utf8_decodeFN($entry);
            }
        }
    }

    /**
     * Remove empty directories recursively (bottom-up).
     */
    protected function _cleanEmptyDirs($dir) {
        if (!is_dir($dir)) return;
        $entries = scandir($dir);
        $empty = true;
        foreach ($entries as $entry) {
            if ($entry === '.' || $entry === '..') continue;
            $path = $dir . '/' . $entry;
            if (is_dir($path)) {
                $this->_cleanEmptyDirs($path);
                if (is_dir($path)) $empty = false;
            } else {
                $empty = false;
            }
        }
        if ($empty) @rmdir($dir);
    }

    /**
     * Handle file move
     */
    protected function ajaxMove() {
        global $INPUT;

        $ids = $INPUT->arr('ids');
        if (empty($ids)) {
            $id = $INPUT->str('id');
            if ($id) $ids = array($id);
        }
        $destNs = cleanID($INPUT->str('dest'));

        $results = array();
        $mappings = array(); // old → new ID mappings for relink
        foreach ($ids as $id) {
            $id = cleanID($id);

            if (auth_quickaclcheck($id) < AUTH_DELETE) {
                $results[] = array('id' => $id, 'success' => false, 'error' => $this->getLang('error_permission'));
                continue;
            }

            $name = noNS($id);
            $newId = $destNs ? $destNs . ':' . $name : $name;

            if (auth_quickaclcheck($newId) < AUTH_UPLOAD) {
                $results[] = array('id' => $id, 'success' => false, 'error' => $this->getLang('error_permission'));
                continue;
            }

            $src = mediaFN($id);
            $dst = mediaFN($newId);

            if (!file_exists($src)) {
                $results[] = array('id' => $id, 'success' => false, 'error' => $this->getLang('error_notfound'));
                continue;
            }

            io_makeFileDir($dst);
            if (rename($src, $dst)) {
                $results[] = array('id' => $id, 'success' => true, 'newId' => $newId);
                $mappings[] = array('old' => $id, 'new' => $newId);
            } else {
                $results[] = array('id' => $id, 'success' => false, 'error' => $this->getLang('error_move'));
            }
        }

        // Count affected pages for the relink prompt
        $affectedPages = 0;
        if (!empty($mappings)) {
            $affectedPages = $this->countAffectedPages($mappings);
        }

        $this->ajaxSuccess(array(
            'results'       => $results,
            'mappings'      => $mappings,
            'affectedPages' => $affectedPages,
        ));
    }

    /**
     * Search for files
     */
    protected function ajaxSearch() {
        global $INPUT, $conf;

        $query = $INPUT->str('q');
        $filter = $INPUT->str('filter', '');
        $ns = cleanID($INPUT->str('ns', ''));

        if (strlen($query) < 2) {
            $this->ajaxSuccess(array('files' => array()));
            return;
        }

        $results = array();
        $this->searchRecursive($conf['mediadir'], $ns, $query, $filter, $results);

        $this->ajaxSuccess(array('files' => $results));
    }

    /**
     * Recursively search for files matching query
     */
    protected function searchRecursive($baseDir, $ns, $query, $filter, &$results, $depth = 0) {
        if ($depth > 20 || count($results) > 500) return;

        $dir = $baseDir;
        if ($ns) {
            $dir .= '/' . utf8_encodeFN(str_replace(':', '/', $ns));
        }
        if (!is_dir($dir)) return;

        $entries = scandir($dir);
        foreach ($entries as $entry) {
            if ($entry[0] === '.') continue;
            $path = $dir . '/' . $entry;
            $childNs = $ns ? $ns . ':' . utf8_decodeFN($entry) : utf8_decodeFN($entry);

            if (is_dir($path)) {
                $this->searchRecursive($baseDir, $childNs, $query, $filter, $results, $depth + 1);
            } else {
                $name = utf8_decodeFN($entry);
                if (stripos($name, $query) === false) continue;

                $id = $childNs;
                if (auth_quickaclcheck($id) < AUTH_READ) continue;

                $fileInfo = $this->buildFileInfo($id, $path);
                if (!$fileInfo) continue;
                if ($filter && !$this->matchFilter($fileInfo, $filter)) continue;

                $results[] = $fileInfo;
            }
        }
    }

    /**
     * Get file usage across wiki pages
     */
    protected function ajaxUsage() {
        global $INPUT;

        $id = cleanID($INPUT->str('id'));
        if (auth_quickaclcheck($id) < AUTH_READ) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        $usages = array();

        // Use DokuWiki's search indexer — it tracks media references properly
        try {
            $indexer = idx_get_indexer();
            if ($indexer) {
                $result = $indexer->lookupKey('relation_media', $id);
                if (is_array($result)) {
                    foreach ($result as $pageId) {
                        if (!is_string($pageId)) continue;
                        if (auth_quickaclcheck($pageId) < AUTH_READ) continue;
                        $usages[] = array(
                            'page'  => $pageId,
                            'title' => p_get_first_heading($pageId) ?: $pageId,
                        );
                    }
                }

                // Also check with leading colon variant if indexer returned nothing
                if (empty($usages)) {
                    $result = $indexer->lookupKey('relation_media', ':' . $id);
                    if (is_array($result)) {
                        foreach ($result as $pageId) {
                            if (!is_string($pageId)) continue;
                            if (auth_quickaclcheck($pageId) < AUTH_READ) continue;
                            $usages[] = array(
                                'page'  => $pageId,
                                'title' => p_get_first_heading($pageId) ?: $pageId,
                            );
                        }
                    }
                }
            }
        } catch (\Exception $e) {
            // Indexer failed — fall through to grep
        } catch (\Error $e) {
            // Indexer failed — fall through to grep
        }

        // Last resort: grep-based search if indexer is unavailable or empty
        if (empty($usages)) {
            global $conf;
            $this->searchPagesForMedia($conf['datadir'], '', $id, $usages);
        }

        $this->ajaxSuccess(array(
            'id'     => $id,
            'usages' => $usages,
        ));
    }

    /**
     * Fallback grep-based search for media references in pages.
     */
    protected function searchPagesForMedia($baseDir, $ns, $mediaId, &$usages, $depth = 0) {
        if ($depth > 15 || count($usages) > 100) return;

        $dir = $baseDir;
        if ($ns) {
            $dir .= '/' . utf8_encodeFN(str_replace(':', '/', $ns));
        }
        if (!is_dir($dir)) return;

        // Build patterns for various ways the media might be referenced
        $idVariants = array(
            preg_quote($mediaId, '/'),
            preg_quote(':' . $mediaId, '/'),
        );
        if (strpos($mediaId, ':') !== false) {
            $idVariants[] = preg_quote(noNS($mediaId), '/');
        }
        $idPattern = '(?:' . implode('|', $idVariants) . ')';

        // Match in {{ }} embeds, data plugin entries (= :id or = :id|caption), and table cells (| :id |)
        $combinedPattern = '/(?:\{\{[^}]*' . $idPattern . '[\s|?}]|=\s*' . $idPattern . '\s*(?:\|.*)?$|\|\s*' . $idPattern . '\s*[\|\n])/m';

        $entries = scandir($dir);
        foreach ($entries as $entry) {
            if ($entry[0] === '.') continue;
            $path = $dir . '/' . $entry;

            if (is_dir($path)) {
                $childNs = $ns ? $ns . ':' . utf8_decodeFN($entry) : utf8_decodeFN($entry);
                $this->searchPagesForMedia($baseDir, $childNs, $mediaId, $usages, $depth + 1);
            } else {
                if (pathinfo($entry, PATHINFO_EXTENSION) !== 'txt') continue;

                $content = file_get_contents($path);
                $pageName = pathinfo($entry, PATHINFO_FILENAME);
                $pageId = $ns ? $ns . ':' . utf8_decodeFN($pageName) : utf8_decodeFN($pageName);

                if (preg_match($combinedPattern, $content)) {
                    $usages[] = array(
                        'page'  => $pageId,
                        'title' => p_get_first_heading($pageId) ?: $pageId,
                    );
                }
            }
        }
    }

    /**
     * Get detailed file info
     */
    protected function ajaxFileInfo() {
        global $INPUT;

        $id = cleanID($INPUT->str('id'));
        if (auth_quickaclcheck($id) < AUTH_READ) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        $fileInfo = $this->buildFileInfo($id);
        if (!$fileInfo) {
            $this->ajaxError(404, $this->getLang('error_notfound'));
            return;
        }

        $this->ajaxSuccess(array('file' => $fileInfo));
    }

    /**
     * Save edited image
     */
    protected function ajaxSaveEdit() {
        global $INPUT;

        $id = cleanID($INPUT->str('id'));
        $saveAsNew = $INPUT->bool('save_as_new');
        $imageData = $INPUT->str('image_data');

        if (!$imageData) {
            $this->ajaxError(400, $this->getLang('error_invalid'));
            return;
        }

        // Determine target ID
        $targetId = $id;
        if ($saveAsNew) {
            $ns = getNS($id);
            $name = noNS($id);
            $ext = pathinfo($name, PATHINFO_EXTENSION);
            $base = pathinfo($name, PATHINFO_FILENAME);
            $newName = $base . '_edited.' . $ext;
            $targetId = $ns ? $ns . ':' . $newName : $newName;

            // Increment if exists
            $counter = 1;
            while (file_exists(mediaFN($targetId))) {
                $newName = $base . '_edited_' . $counter . '.' . $ext;
                $targetId = $ns ? $ns . ':' . $newName : $newName;
                $counter++;
            }
        }

        if (auth_quickaclcheck($targetId) < AUTH_UPLOAD) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        // Decode base64 image data
        if (preg_match('/^data:image\/(\w+);base64,/', $imageData, $matches)) {
            $imageData = substr($imageData, strpos($imageData, ',') + 1);
        }

        $decoded = base64_decode($imageData);
        if (!$decoded) {
            $this->ajaxError(400, $this->getLang('error_invalid'));
            return;
        }

        $targetPath = mediaFN($targetId);
        io_makeFileDir($targetPath);

        if (file_put_contents($targetPath, $decoded)) {
            $fileInfo = $this->buildFileInfo($targetId);
            $this->ajaxSuccess(array('file' => $fileInfo));
        } else {
            $this->ajaxError(500, $this->getLang('error_upload'));
        }
    }

    /**
     * Create a new folder/namespace
     */
    protected function ajaxNewFolder() {
        global $INPUT, $conf;

        $ns = cleanID($INPUT->str('ns'));
        $name = cleanID($INPUT->str('name'));

        if (!$name) {
            $this->ajaxError(400, $this->getLang('error_invalid'));
            return;
        }

        $newNs = $ns ? $ns . ':' . $name : $name;
        if (auth_quickaclcheck($newNs . ':*') < AUTH_UPLOAD) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        $dir = $conf['mediadir'] . '/' . utf8_encodeFN(str_replace(':', '/', $newNs));
        if (!io_mkdir_p($dir)) {
            $this->ajaxError(500, $this->getLang('error_invalid'));
            return;
        }

        // DokuWiki won't persist empty dirs without a placeholder, but the dir is created
        $this->ajaxSuccess(array('ns' => $newNs, 'name' => $name));
    }

    /**
     * Get revision history for a media file.
     * Returns the current version plus all old revisions with metadata.
     */
    protected function ajaxRevisions() {
        global $INPUT;

        $mediaId = cleanID($INPUT->str('media'));
        if (!$mediaId) {
            $this->ajaxError(400, 'Missing media ID');
            return;
        }

        if (auth_quickaclcheck($mediaId) < AUTH_READ) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        $currentFile = mediaFN($mediaId);
        $revisions = array();

        // Current version
        if (file_exists($currentFile)) {
            $stat = stat($currentFile);
            $ext = strtolower(pathinfo(noNS($mediaId), PATHINFO_EXTENSION));
            $isImage = in_array($ext, array('jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp'));
            $revisions[] = array(
                'rev'     => 0,
                'current' => true,
                'date'    => $stat['mtime'],
                'size'    => $stat['size'],
                'user'    => '',
                'sum'     => '',
                'url'     => ml($mediaId, '', true, '&', false),
                'thumbUrl' => $isImage ? ml($mediaId, array('w' => 120, 'h' => 120), true, '&', false) : '',
                'isImage' => $isImage,
            );
        }

        // Old revisions — use DokuWiki's changelog API
        $changelog = new \dokuwiki\ChangeLog\MediaChangeLog($mediaId);
        $revs = $changelog->getRevisions(0, 50);

        foreach ($revs as $rev) {
            $info = $changelog->getRevisionInfo($rev);
            $revFile = mediaFN($mediaId, $rev);
            if (!file_exists($revFile)) continue;

            $stat = @stat($revFile);
            $ext = strtolower(pathinfo(noNS($mediaId), PATHINFO_EXTENSION));
            $isImage = in_array($ext, array('jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp'));

            $revisions[] = array(
                'rev'     => $rev,
                'current' => false,
                'date'    => $rev,
                'size'    => $stat ? $stat['size'] : 0,
                'user'    => $info['user'] ?? ($info['ip'] ?? ''),
                'sum'     => $info['sum'] ?? '',
                'url'     => ml($mediaId, array('rev' => $rev), true, '&', false),
                'thumbUrl' => $isImage ? ml($mediaId, array('w' => 120, 'h' => 120, 'rev' => $rev), true, '&', false) : '',
                'isImage' => $isImage,
            );
        }

        $this->ajaxSuccess(array(
            'media'     => $mediaId,
            'name'      => noNS($mediaId),
            'revisions' => $revisions,
        ));
    }

    /**
     * Delete a specific old revision of a media file.
     * Cannot delete the current version — only attic (old) revisions.
     */
    protected function ajaxDelRevision() {
        global $INPUT;

        $mediaId = cleanID($INPUT->str('media'));
        $rev = $INPUT->int('rev');

        if (!$mediaId || !$rev) {
            $this->ajaxError(400, 'Missing media ID or revision');
            return;
        }

        if (auth_quickaclcheck($mediaId) < AUTH_DELETE) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        // Locate the attic file for this revision
        $revFile = mediaFN($mediaId, $rev);
        if (!file_exists($revFile)) {
            $this->ajaxError(404, 'Revision not found');
            return;
        }

        // Delete the attic file
        if (!@unlink($revFile)) {
            $this->ajaxError(500, 'Failed to delete revision file');
            return;
        }

        $this->ajaxSuccess(array(
            'media'   => $mediaId,
            'rev'     => $rev,
            'deleted' => true,
        ));
    }

    /**
     * Restore an old revision as the current version.
     * Saves the current file to attic first, then copies the old revision into place.
     */
    protected function ajaxRestoreRevision() {
        global $INPUT;

        $mediaId = cleanID($INPUT->str('media'));
        $rev = $INPUT->int('rev');

        if (!$mediaId || !$rev) {
            $this->ajaxError(400, 'Missing media ID or revision');
            return;
        }

        if (auth_quickaclcheck($mediaId) < AUTH_UPLOAD) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        // Locate the attic file
        $revFile = mediaFN($mediaId, $rev);
        if (!file_exists($revFile)) {
            $this->ajaxError(404, 'Revision not found');
            return;
        }

        $currentFile = mediaFN($mediaId);

        // Save current version to attic before overwriting
        if (file_exists($currentFile)) {
            media_saveOldRevision($mediaId);
        }

        // Copy the old revision to become the current file
        if (!copy($revFile, $currentFile)) {
            $this->ajaxError(500, 'Failed to restore revision');
            return;
        }

        chmod($currentFile, 0644);

        // Log the restore
        addMediaLogEntry(time(), $mediaId, DOKU_CHANGE_TYPE_REVERT,
            'Restored revision ' . $rev);

        $this->ajaxSuccess(array(
            'media'    => $mediaId,
            'rev'      => $rev,
            'restored' => true,
            'size'     => filesize($currentFile),
        ));
    }

    /**
     * Count how many pages reference any of the old media IDs in the given mappings.
     *
     * @param array $mappings Array of ['old' => oldId, 'new' => newId]
     * @return int
     */
    protected function countAffectedPages($mappings) {
        $pages = array();
        try {
            $indexer = idx_get_indexer();
            if ($indexer) {
                foreach ($mappings as $map) {
                    foreach (array($map['old'], ':' . $map['old']) as $lookupId) {
                        $result = $indexer->lookupKey('relation_media', $lookupId);
                        if (is_array($result)) {
                            foreach ($result as $pageId) {
                                if (is_string($pageId)) $pages[$pageId] = true;
                            }
                        }
                    }
                }
            }
        } catch (\Exception $e) {} catch (\Error $e) {}

        // Fallback grep if indexer found nothing
        if (empty($pages)) {
            global $conf;
            foreach ($mappings as $map) {
                $this->grepPagesForMedia($conf['datadir'], '', $map['old'], $pages);
            }
        }

        return count($pages);
    }

    /**
     * Simple recursive grep to find pages referencing a media ID.
     */
    protected function grepPagesForMedia($baseDir, $ns, $mediaId, &$pages, $depth = 0) {
        if ($depth > 15 || count($pages) > 500) return;
        $dir = $baseDir;
        if ($ns) $dir .= '/' . utf8_encodeFN(str_replace(':', '/', $ns));
        if (!is_dir($dir)) return;

        $idVariants = array(preg_quote($mediaId, '/'), preg_quote(':' . $mediaId, '/'));
        if (strpos($mediaId, ':') !== false) $idVariants[] = preg_quote(noNS($mediaId), '/');
        $idPattern = '(?:' . implode('|', $idVariants) . ')';

        // Match in {{ }} embeds, data plugin entries (= :id or = :id|caption), and table cells (| :id |)
        $regex = '/(?:\{\{[^}]*' . $idPattern . '[\s|?}]|=\s*' . $idPattern . '\s*(?:\|.*)?$|\|\s*' . $idPattern . '\s*[\|\n])/m';

        foreach (scandir($dir) as $entry) {
            if ($entry[0] === '.') continue;
            $path = $dir . '/' . $entry;
            if (is_dir($path)) {
                $childNs = $ns ? $ns . ':' . utf8_decodeFN($entry) : utf8_decodeFN($entry);
                $this->grepPagesForMedia($baseDir, $childNs, $mediaId, $pages, $depth + 1);
            } elseif (pathinfo($entry, PATHINFO_EXTENSION) === 'txt') {
                if (preg_match($regex, file_get_contents($path))) {
                    $pageName = pathinfo($entry, PATHINFO_FILENAME);
                    $pageId = $ns ? $ns . ':' . utf8_decodeFN($pageName) : utf8_decodeFN($pageName);
                    $pages[$pageId] = true;
                }
            }
        }
    }

    /**
     * Update media references across all wiki pages.
     * Accepts an array of old→new ID mappings and does find/replace in page source.
     */
    protected function ajaxRelink() {
        global $INPUT, $conf;

        $raw = $INPUT->str('mappings');
        if (!$raw) {
            $mappings = $INPUT->arr('mappings');
        } else {
            $mappings = json_decode($raw, true);
        }

        if (empty($mappings) || !is_array($mappings)) {
            $this->ajaxError(400, 'No mappings provided');
            return;
        }

        // Build regex patterns for each old ID
        $replacements = array();
        foreach ($mappings as $map) {
            if (empty($map['old']) || empty($map['new'])) continue;
            $oldId = cleanID($map['old']);
            $newId = cleanID($map['new']);
            if (!$oldId || !$newId || $oldId === $newId) continue;
            $replacements[$oldId] = $newId;
        }

        if (empty($replacements)) {
            $this->ajaxSuccess(array('updated' => 0, 'pages' => array()));
            return;
        }

        $updated = array();
        $this->relinkPagesRecursive($conf['datadir'], '', $replacements, $updated);

        $this->ajaxSuccess(array(
            'updated' => count($updated),
            'pages'   => $updated,
        ));
    }

    /**
     * Recursively scan pages and replace old media IDs with new ones.
     */
    protected function relinkPagesRecursive($baseDir, $ns, $replacements, &$updated, $depth = 0) {
        if ($depth > 15) return;
        $dir = $baseDir;
        if ($ns) $dir .= '/' . utf8_encodeFN(str_replace(':', '/', $ns));
        if (!is_dir($dir)) return;

        foreach (scandir($dir) as $entry) {
            if ($entry[0] === '.') continue;
            $path = $dir . '/' . $entry;

            if (is_dir($path)) {
                $childNs = $ns ? $ns . ':' . utf8_decodeFN($entry) : utf8_decodeFN($entry);
                $this->relinkPagesRecursive($baseDir, $childNs, $replacements, $updated, $depth + 1);
                continue;
            }

            if (pathinfo($entry, PATHINFO_EXTENSION) !== 'txt') continue;

            $content = file_get_contents($path);
            $original = $content;

            foreach ($replacements as $oldId => $newId) {
                $variants = array(
                    preg_quote($oldId, '/'),
                    preg_quote(':' . $oldId, '/'),
                );

                foreach ($variants as $pattern) {
                    // 1. Standard media embed: {{oldId}}, {{:oldId?params|caption}}, {{ oldId }}
                    $content = preg_replace(
                        '/(\{\{[\s]*)(' . $pattern . ')([\s?|}\]])/',
                        '${1}:' . $newId . '${3}',
                        $content
                    );

                    // 2. Data plugin entries: key = :oldId or key = :oldId|caption
                    $content = preg_replace(
                        '/(=\s*)(' . $pattern . ')(\s*(?:\|.*)?$)/m',
                        '${1}:' . $newId . '${3}',
                        $content
                    );

                    // 3. Struct/data table cells and other bare references after pipe or whitespace
                    $content = preg_replace(
                        '/(\|\s*)(' . $pattern . ')(\s*[\|\n])/',
                        '${1}:' . $newId . '${3}',
                        $content
                    );
                }
            }

            if ($content !== $original) {
                $pageName = pathinfo($entry, PATHINFO_FILENAME);
                $pageId = $ns ? $ns . ':' . utf8_decodeFN($pageName) : utf8_decodeFN($pageName);

                // Check write permission
                if (auth_quickaclcheck($pageId) < AUTH_EDIT) continue;

                // Save with a proper DokuWiki page revision
                saveWikiText($pageId, $content, 'MediaPlus: updated media references after move/rename');
                $updated[] = $pageId;
            }
        }
    }

    /**
     * List the contents of a zip file stored in the media library.
     */
    protected function ajaxZipList() {
        global $INPUT;

        $mediaId = cleanID($INPUT->str('media'));
        if (!$mediaId) {
            $this->ajaxError(400, 'No media ID');
            return;
        }

        if (auth_quickaclcheck($mediaId) < AUTH_READ) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        $file = mediaFN($mediaId);
        if (!file_exists($file)) {
            $this->ajaxError(404, $this->getLang('error_notfound'));
            return;
        }

        $zip = $this->openZipReadonly($file);
        if (is_string($zip)) {
            $this->ajaxError(500, 'Cannot open zip: ' . $zip);
            return;
        }

        $path = $INPUT->str('path', '');
        $path = trim($path, '/');

        $imageExts = array('jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg');
        $dirs = array();
        $files = array();
        $seenDirs = array();

        for ($i = 0; $i < $zip->numFiles; $i++) {
            $entry = $zip->statIndex($i);
            $name = $entry['name'];

            // Skip macOS resource forks and hidden files
            if (strpos($name, '__MACOSX') === 0 || strpos(basename($name), '.') === 0) continue;

            // If we're in a subdirectory, filter to that path
            if ($path) {
                if (strpos($name, $path . '/') !== 0) continue;
                $relative = substr($name, strlen($path) + 1);
            } else {
                $relative = $name;
            }

            if (!$relative || $relative === '') continue;

            // Check if it's a direct child or deeper
            $parts = explode('/', $relative);
            if (count($parts) === 1 && substr($name, -1) !== '/') {
                // Direct child file
                $ext = strtolower(pathinfo($relative, PATHINFO_EXTENSION));
                $isImage = in_array($ext, $imageExts);
                $files[] = array(
                    'name'    => $relative,
                    'path'    => $name,
                    'size'    => $entry['size'],
                    'ext'     => $ext,
                    'isImage' => $isImage,
                    'index'   => $i,
                );
            } elseif (count($parts) >= 2) {
                // Subdirectory
                $dirName = $parts[0];
                if (!isset($seenDirs[$dirName])) {
                    $seenDirs[$dirName] = true;
                    $dirPath = $path ? $path . '/' . $dirName : $dirName;
                    $dirs[] = array(
                        'name' => $dirName,
                        'path' => $dirPath,
                    );
                }
            }
        }

        $zip->close();

        $this->ajaxSuccess(array(
            'media'  => $mediaId,
            'path'   => $path,
            'dirs'   => $dirs,
            'files'  => $files,
            'total'  => count($dirs) + count($files),
        ));
    }

    /**
     * Extract files from a zip to the current namespace.
     */
    protected function ajaxZipExtract() {
        global $INPUT;

        $mediaId = cleanID($INPUT->str('media'));
        $ns = cleanID($INPUT->str('ns', ''));
        $entries = $INPUT->arr('entries'); // array of zip entry paths

        if (!$mediaId || empty($entries)) {
            $this->ajaxError(400, 'Missing media ID or entries');
            return;
        }

        if (auth_quickaclcheck($ns . ':*') < AUTH_UPLOAD) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        $file = mediaFN($mediaId);
        $zip = $this->openZipReadonly($file);
        if (is_string($zip)) {
            $this->ajaxError(500, 'Cannot open zip: ' . $zip);
            return;
        }

        $results = array();
        foreach ($entries as $entryPath) {
            $data = $zip->getFromName($entryPath);
            if ($data === false) {
                $results[] = array('path' => $entryPath, 'success' => false, 'error' => 'Not found in zip');
                continue;
            }

            $name = basename($entryPath);
            $cleanName = cleanID(pathinfo($name, PATHINFO_FILENAME), false, true) . '.' . strtolower(pathinfo($name, PATHINFO_EXTENSION));
            $targetId = $ns ? $ns . ':' . $cleanName : $cleanName;
            $destFile = mediaFN($targetId);

            // Don't overwrite
            $counter = 0;
            while (file_exists($destFile)) {
                $counter++;
                $base = pathinfo($cleanName, PATHINFO_FILENAME);
                $ext = pathinfo($cleanName, PATHINFO_EXTENSION);
                $newName = $base . '_' . $counter . '.' . $ext;
                $targetId = $ns ? $ns . ':' . $newName : $newName;
                $destFile = mediaFN($targetId);
            }

            io_makeFileDir($destFile);
            if (file_put_contents($destFile, $data) !== false) {
                chmod($destFile, 0644);
                addMediaLogEntry(time(), $targetId, DOKU_CHANGE_TYPE_CREATE, 'Extracted from ' . noNS($mediaId));
                $results[] = array('path' => $entryPath, 'success' => true, 'id' => $targetId, 'name' => noNS($targetId));
            } else {
                $results[] = array('path' => $entryPath, 'success' => false, 'error' => 'Write failed');
            }
        }

        $zip->close();
        $this->ajaxSuccess(array('results' => $results));
    }

    /**
     * Serve a single file from inside a zip — raw bytes with correct Content-Type.
     * Used for image previews and file downloads.
     */
    protected function ajaxZipFile() {
        global $INPUT;

        $mediaId = cleanID($INPUT->str('media'));
        $entryPath = $INPUT->str('entry');
        $download = $INPUT->bool('download');

        if (!$mediaId || !$entryPath) {
            $this->ajaxError(400, 'Missing media or entry');
            return;
        }

        if (auth_quickaclcheck($mediaId) < AUTH_READ) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        $file = mediaFN($mediaId);
        if (!file_exists($file)) {
            $this->ajaxError(404, $this->getLang('error_notfound'));
            return;
        }

        $zip = $this->openZipReadonly($file);
        if (is_string($zip)) {
            $this->ajaxError(500, 'Cannot open zip: ' . $zip);
            return;
        }

        $data = $zip->getFromName($entryPath);
        $zip->close();

        if ($data === false) {
            $this->ajaxError(404, 'Entry not found in zip');
            return;
        }

        // Determine MIME type
        $ext = strtolower(pathinfo($entryPath, PATHINFO_EXTENSION));
        $mimeMap = array(
            'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png',
            'gif' => 'image/gif', 'webp' => 'image/webp', 'bmp' => 'image/bmp',
            'svg' => 'image/svg+xml', 'ico' => 'image/x-icon',
            'pdf' => 'application/pdf',
            'txt' => 'text/plain', 'md' => 'text/plain', 'csv' => 'text/csv',
            'html' => 'text/html', 'htm' => 'text/html', 'xml' => 'text/xml',
            'json' => 'application/json', 'css' => 'text/css', 'js' => 'application/javascript',
            'mp4' => 'video/mp4', 'webm' => 'video/webm', 'mov' => 'video/quicktime',
            'avi' => 'video/x-msvideo', 'mkv' => 'video/x-matroska',
            'mp3' => 'audio/mpeg', 'ogg' => 'audio/ogg', 'wav' => 'audio/wav',
            'flac' => 'audio/flac', 'aac' => 'audio/aac',
        );
        $mime = isset($mimeMap[$ext]) ? $mimeMap[$ext] : 'application/octet-stream';
        $filename = basename($entryPath);
        $total = strlen($data);

        header('Content-Type: ' . $mime);
        header('Accept-Ranges: bytes');
        header('Cache-Control: private, max-age=3600');

        if ($download) {
            header('Content-Disposition: attachment; filename="' . $filename . '"');
        } else {
            header('Content-Disposition: inline; filename="' . $filename . '"');
        }

        // Handle Range requests for video/audio seeking
        if (isset($_SERVER['HTTP_RANGE'])) {
            $range = $_SERVER['HTTP_RANGE'];
            if (preg_match('/bytes=(\d*)-(\d*)/', $range, $m)) {
                $start = $m[1] !== '' ? (int)$m[1] : 0;
                $end = $m[2] !== '' ? (int)$m[2] : $total - 1;
                if ($start >= $total) $start = $total - 1;
                if ($end >= $total) $end = $total - 1;
                $length = $end - $start + 1;

                header('HTTP/1.1 206 Partial Content');
                header('Content-Range: bytes ' . $start . '-' . $end . '/' . $total);
                header('Content-Length: ' . $length);
                echo substr($data, $start, $length);
                exit;
            }
        }

        header('Content-Length: ' . $total);
        echo $data;
        exit;
    }

    /**
     * Return server configuration info for the settings panel.
     */
    protected function ajaxServerInfo() {
        global $conf, $INFO;

        $phpMax = $this->getPhpUploadMaxSize();
        $pluginMax = (int)$this->getConf('upload_maxsize');
        $effectiveMax = $pluginMax > 0 ? min($pluginMax, $phpMax) : $phpMax;

        $mediaDir = $conf['mediadir'];
        $diskFree = function_exists('disk_free_space') ? @disk_free_space($mediaDir) : false;
        $diskTotal = function_exists('disk_total_space') ? @disk_total_space($mediaDir) : false;

        $isAdmin = (isset($INFO['isadmin']) && $INFO['isadmin']) ||
                   (isset($INFO['ismanager']) && $INFO['ismanager']) ||
                   (function_exists('auth_isadmin') && auth_isadmin());

        $this->ajaxSuccess(array(
            'php' => array(
                'upload_max_filesize' => ini_get('upload_max_filesize'),
                'upload_max_bytes'    => $this->parseIniSize(ini_get('upload_max_filesize')),
                'post_max_size'       => ini_get('post_max_size'),
                'post_max_bytes'      => $this->parseIniSize(ini_get('post_max_size')),
                'max_execution_time'  => (int)ini_get('max_execution_time'),
                'max_input_time'      => (int)ini_get('max_input_time'),
                'memory_limit'        => ini_get('memory_limit'),
                'php_version'         => phpversion(),
                'curl_available'      => function_exists('curl_init'),
                'allow_url_fopen'     => (bool)ini_get('allow_url_fopen'),
            ),
            'dokuwiki' => array(
                'version'         => defined('DOKU_VERSION') ? DOKU_VERSION : 'unknown',
            ),
            'plugin' => array(
                'upload_maxsize'   => $pluginMax,
                'effective_max'    => $effectiveMax,
                'default_theme'    => $this->getConf('default_theme') ?: 'tokyo',
                'external_editor'  => $this->getConf('external_editor') ?: '(not set)',
                'enable_editor'    => (bool)$this->getConf('enable_editor'),
                'enable_usage'     => (bool)$this->getConf('enable_usage'),
                'enable_batch'     => (bool)$this->getConf('enable_batch'),
            ),
            'disk' => array(
                'free'  => $diskFree !== false ? $diskFree : null,
                'total' => $diskTotal !== false ? $diskTotal : null,
            ),
            'isAdmin' => $isAdmin,
            'adminUrl' => DOKU_BASE . 'doku.php?do=admin&page=config',
        ));
    }

    /**
     * Translate ZipArchive error code to human-readable message.
     */
    protected function zipErrorMessage($code, $file) {
        $size = file_exists($file) ? filesize($file) : 0;
        $sizeStr = $this->formatBytes($size);
        $memLimit = ini_get('memory_limit');

        $errors = array(
            \ZipArchive::ER_EXISTS  => 'File already exists',
            \ZipArchive::ER_INCONS  => 'Zip archive is inconsistent (possibly corrupted)',
            \ZipArchive::ER_INVAL   => 'Invalid argument',
            \ZipArchive::ER_MEMORY  => 'Memory allocation failure (file: ' . $sizeStr . ', memory_limit: ' . $memLimit . ')',
            \ZipArchive::ER_NOENT   => 'File not found',
            \ZipArchive::ER_NOZIP   => 'Not a valid zip archive',
            \ZipArchive::ER_OPEN    => 'Cannot open file (check permissions)',
            \ZipArchive::ER_READ    => 'Read error',
            \ZipArchive::ER_SEEK    => 'Seek error',
        );

        $msg = isset($errors[$code]) ? $errors[$code] : 'Unknown zip error (code ' . $code . ')';
        return $msg . ' [file: ' . basename($file) . ', size: ' . $sizeStr . ', memory_limit: ' . $memLimit . ']';
    }

    /**
     * Open a zip file for reading with proper limits.
     * Returns ZipArchive on success, or string error message on failure.
     */
    protected function openZipReadonly($file) {
        @set_time_limit(300);
        @ini_set('memory_limit', '1G');

        $zip = new \ZipArchive();
        // RDONLY (value 16) available since PHP 7.4.3 — avoids lock/temp files for read-only access
        $flags = PHP_VERSION_ID >= 70403 ? 16 : 0;
        $res = $zip->open($file, $flags);
        if ($res !== true) {
            return $this->zipErrorMessage($res, $file);
        }
        return $zip;
    }

    protected function formatBytes($bytes) {
        if ($bytes >= 1073741824) return round($bytes / 1073741824, 1) . ' GB';
        if ($bytes >= 1048576) return round($bytes / 1048576, 1) . ' MB';
        if ($bytes >= 1024) return round($bytes / 1024, 1) . ' KB';
        return $bytes . ' B';
    }

    /**
     * Parse PHP ini size strings (e.g. '128M') to bytes.
     */
    protected function parseIniSize($val) {
        $val = trim($val);
        if ($val === '' || $val === '-1') return 0;
        $num = (float)$val;
        $suffix = strtolower(substr($val, -1));
        switch ($suffix) {
            case 'g': $num *= 1024;
            case 'm': $num *= 1024;
            case 'k': $num *= 1024;
        }
        return (int)$num;
    }

    /**
     * Scrape images from a URL. Fetches the page HTML and extracts image src attributes.
     */
    protected function ajaxScrape() {
        global $INPUT;

        $url = trim($INPUT->str('url'));
        if (!$url || !preg_match('/^https?:\/\//i', $url)) {
            $this->ajaxError(400, 'Invalid URL');
            return;
        }

        // Check if PHP can fetch URLs
        if (!ini_get('allow_url_fopen')) {
            $this->ajaxError(500, 'Server cannot fetch external URLs (allow_url_fopen is disabled in php.ini)');
            return;
        }

        $ctx = stream_context_create(array(
            'http' => array(
                'timeout' => 15,
                'user_agent' => 'MediaPlus/DokuWiki Image Scraper',
                'follow_location' => true,
                'max_redirects' => 5,
            ),
            'ssl' => array(
                'verify_peer' => false,
                'verify_peer_name' => false,
            ),
        ));

        // ── Site-specific handlers ──
        $images = array();
        $notes = array();
        if (!function_exists('curl_init')) {
            $notes[] = 'Warning: cURL not available — some sites may block requests';
        }

        // Reddit: use JSON API for gallery/carousel posts
        if (preg_match('/reddit\.com\/r\/\w+\/comments\//i', $url) ||
            preg_match('/redd\.it\//i', $url)) {
            $images = $this->scrapeReddit($url, $ctx, $notes);
        }

        // Imgur: handle albums and gallery pages
        if (empty($images) && preg_match('/imgur\.com\/(a|gallery)\/(\w+)/i', $url, $imgurMatch)) {
            $images = $this->scrapeImgur($url, $imgurMatch[2], $ctx);
        }

        // Wikipedia/Wikimedia: deduplicate px variants, get highest resolution
        if (empty($images) && preg_match('/(wikipedia\.org|wikimedia\.org|mediawiki\.org)/i', $url)) {
            $images = $this->scrapeWikipedia($url, $ctx, $notes);
        }

        // ── Always fall back to generic HTML scraper if nothing found yet ──
        if (empty($images)) {
            if (!empty($notes)) $notes[] = 'Falling back to HTML scraper';
            $images = $this->scrapeGenericHtml($url, $ctx);
        }

        $this->ajaxSuccess(array(
            'url'    => $url,
            'images' => $images,
            'count'  => count($images),
            'notes'  => implode('; ', $notes),
        ));
    }

    /**
     * Scrape images from a Reddit post via the JSON API.
     * Handles gallery/carousel posts, single-image posts, and preview images.
     */
    protected function scrapeReddit($url, $defaultCtx, &$notes = array()) {
        // Clean the URL
        $cleanUrl = preg_replace('/\?.*$/', '', rtrim($url, '/'));

        // Try multiple URL variants with raw_json=1
        $attempts = array(
            'https://www.reddit.com' . parse_url($cleanUrl, PHP_URL_PATH) . '.json?raw_json=1',
            'https://old.reddit.com' . parse_url($cleanUrl, PHP_URL_PATH) . '.json?raw_json=1',
        );
        $attempts = array_unique($attempts);

        $json = false;

        // Prefer cURL — much better at bypassing blocks than file_get_contents
        if (function_exists('curl_init')) {
            foreach ($attempts as $jsonUrl) {
                $notes[] = 'cURL: ' . $jsonUrl;
                $ch = curl_init($jsonUrl);
                curl_setopt_array($ch, array(
                    CURLOPT_RETURNTRANSFER => true,
                    CURLOPT_FOLLOWLOCATION => true,
                    CURLOPT_MAXREDIRS      => 5,
                    CURLOPT_TIMEOUT        => 15,
                    CURLOPT_SSL_VERIFYPEER => false,
                    CURLOPT_HTTPHEADER     => array(
                        'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                        'Accept-Language: en-US,en;q=0.5',
                    ),
                    CURLOPT_USERAGENT      => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
                ));
                $response = curl_exec($ch);
                $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
                $curlErr = curl_error($ch);
                curl_close($ch);

                if ($response !== false && $httpCode >= 200 && $httpCode < 400) {
                    $json = $response;
                    $notes[] = 'Got ' . strlen($json) . ' bytes (HTTP ' . $httpCode . ')';
                    break;
                }
                $notes[] = 'HTTP ' . $httpCode . ($curlErr ? ' — ' . $curlErr : '');
            }
        }

        // Fallback to file_get_contents if cURL not available or failed
        if ($json === false) {
            $redditCtx = stream_context_create(array(
                'http' => array(
                    'timeout' => 15,
                    'user_agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
                    'follow_location' => true,
                    'max_redirects' => 5,
                    'header' => "Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8\r\nAccept-Language: en-US,en;q=0.5\r\n",
                ),
                'ssl' => array(
                    'verify_peer' => false,
                    'verify_peer_name' => false,
                ),
            ));

            foreach ($attempts as $jsonUrl) {
                $notes[] = 'fopen: ' . $jsonUrl;
                $response = @file_get_contents($jsonUrl, false, $redditCtx);
                if ($response !== false) {
                    $json = $response;
                    $notes[] = 'Got ' . strlen($json) . ' bytes';
                    break;
                }
                $err = error_get_last();
                $notes[] = 'Failed: ' . ($err ? $err['message'] : 'unknown');
            }
        }

        if ($json === false) {
            $notes[] = 'All Reddit endpoints failed';
            return array();
        }

        $data = json_decode($json, true);
        if (!is_array($data)) {
            $notes[] = 'JSON decode failed — response starts with: ' . substr($json, 0, 100);
            return array();
        }
        if (empty($data[0]['data']['children'])) {
            $notes[] = 'No post data in JSON — top-level keys: ' . implode(', ', array_keys($data));
            return array();
        }

        $post = $data[0]['data']['children'][0]['data'] ?? null;
        if (!$post) {
            $notes[] = 'Post data is null';
            return array();
        }

        $notes[] = 'Post type: ' . ($post['post_hint'] ?? 'none') .
                   ', is_gallery: ' . ($post['is_gallery'] ?? 'false') .
                   ', media_metadata keys: ' . (isset($post['media_metadata']) ? count($post['media_metadata']) : 0) .
                   ', has url: ' . (!empty($post['url']) ? 'yes' : 'no') .
                   ', has preview: ' . (!empty($post['preview']['images']) ? count($post['preview']['images']) : 0);

        $images = array();
        $seen = array();
        $imageExts = array('jpg', 'jpeg', 'png', 'gif', 'webp');

        // Check if this is a crosspost — if so, use the original post's data
        if (empty($post['media_metadata']) && !empty($post['crosspost_parent_list'])) {
            $origPost = $post['crosspost_parent_list'][0];
            if (!empty($origPost['media_metadata'])) {
                $notes[] = 'Using crosspost parent data';
                $post = $origPost;
            }
        }

        // 1. Gallery/carousel posts — media_metadata contains all images
        if (!empty($post['media_metadata']) && is_array($post['media_metadata'])) {
            $notes[] = 'Found media_metadata with ' . count($post['media_metadata']) . ' entries';
            foreach ($post['media_metadata'] as $key => $meta) {
                if (empty($meta['s']['u']) && empty($meta['s']['gif'])) continue;
                $src = $meta['s']['u'] ?? $meta['s']['gif'] ?? '';
                // Reddit HTML-encodes URLs in JSON
                $src = html_entity_decode($src, ENT_QUOTES, 'UTF-8');
                if (!$src || isset($seen[$src])) continue;
                $seen[$src] = true;

                $ext = strtolower(pathinfo(parse_url($src, PHP_URL_PATH), PATHINFO_EXTENSION));
                if (!in_array($ext, $imageExts)) $ext = 'jpg';
                $name = $key . '.' . $ext;

                $images[] = array('src' => $src, 'name' => $name, 'ext' => $ext);
            }
            $notes[] = 'Extracted ' . count($images) . ' from media_metadata';
        }

        // 2. Gallery_data gives us the order
        if (!empty($post['gallery_data']['items']) && !empty($images)) {
            $ordered = array();
            $imageMap = array();
            foreach ($images as $img) {
                $base = pathinfo($img['name'], PATHINFO_FILENAME);
                $imageMap[$base] = $img;
            }
            foreach ($post['gallery_data']['items'] as $i => $item) {
                $mediaId = $item['media_id'] ?? '';
                if (isset($imageMap[$mediaId])) {
                    $img = $imageMap[$mediaId];
                    $caption = $item['caption'] ?? '';
                    if ($caption) {
                        $safeName = preg_replace('/[^\w\-]/', '_', substr($caption, 0, 50));
                        $img['name'] = $safeName . '.' . $img['ext'];
                    } else {
                        $img['name'] = sprintf('%02d_%s', $i + 1, $img['name']);
                    }
                    $ordered[] = $img;
                }
            }
            if (!empty($ordered)) $images = $ordered;
        }

        // 3. Single image post — url_overridden_by_dest or url
        if (empty($images)) {
            $directUrl = $post['url_overridden_by_dest'] ?? $post['url'] ?? '';
            $notes[] = 'No gallery — checking direct URL: ' . $directUrl;
            if ($directUrl && preg_match('/\.(jpg|jpeg|png|gif|webp)(\?|$)/i', $directUrl, $m)) {
                $ext = strtolower($m[1]);
                $name = basename(parse_url($directUrl, PHP_URL_PATH));
                $images[] = array('src' => $directUrl, 'name' => $name, 'ext' => $ext);
            }
            // Also try i.redd.it URLs that might not have extensions
            if (empty($images) && $directUrl && preg_match('/i\.redd\.it/i', $directUrl)) {
                $notes[] = 'Found i.redd.it URL without known extension, adding as jpg';
                $name = basename(parse_url($directUrl, PHP_URL_PATH));
                if (!pathinfo($name, PATHINFO_EXTENSION)) $name .= '.jpg';
                $images[] = array('src' => $directUrl, 'name' => $name, 'ext' => 'jpg');
            }
        }

        // 4. Preview images (different resolutions)
        if (empty($images) && !empty($post['preview']['images'])) {
            $notes[] = 'Using preview images as fallback';
            foreach ($post['preview']['images'] as $pi) {
                $src = html_entity_decode($pi['source']['u'] ?? '', ENT_QUOTES, 'UTF-8');
                if (!$src || isset($seen[$src])) continue;
                $seen[$src] = true;
                $ext = strtolower(pathinfo(parse_url($src, PHP_URL_PATH), PATHINFO_EXTENSION));
                if (!in_array($ext, $imageExts)) $ext = 'jpg';
                $name = 'preview_' . count($images) . '.' . $ext;
                $images[] = array('src' => $src, 'name' => $name, 'ext' => $ext);
            }
        }

        $notes[] = 'Reddit scraper returning ' . count($images) . ' images';
        return $images;
    }

    /**
     * Scrape images from an Imgur album/gallery via JSON.
     */
    protected function scrapeImgur($url, $albumHash, $ctx) {
        // Try the Imgur API-like endpoint
        $apiUrl = 'https://api.imgur.com/post/v1/posts/' . $albumHash . '?include=media';
        $imgurCtx = stream_context_create(array(
            'http' => array(
                'timeout' => 15,
                'user_agent' => 'MediaPlus/DokuWiki',
                'header' => "Accept: application/json\r\n",
            ),
            'ssl' => array('verify_peer' => false, 'verify_peer_name' => false),
        ));

        $json = @file_get_contents($apiUrl, false, $imgurCtx);
        $images = array();

        if ($json !== false) {
            $data = json_decode($json, true);
            if (!empty($data['media']) && is_array($data['media'])) {
                foreach ($data['media'] as $i => $m) {
                    $src = $m['url'] ?? '';
                    if (!$src) continue;
                    $ext = strtolower(pathinfo(parse_url($src, PHP_URL_PATH), PATHINFO_EXTENSION));
                    $name = $m['name'] ?? sprintf('imgur_%02d.%s', $i + 1, $ext ?: 'jpg');
                    $images[] = array('src' => $src, 'name' => $name, 'ext' => $ext ?: 'jpg');
                }
            }
        }

        // Fallback to HTML scraping if API didn't work
        if (empty($images)) return array();
        return $images;
    }

    /**
     * Scrape images from a Wikipedia/Wikimedia page.
     * Deduplicates thumbnail variants (220px, 300px, 800px, etc.) and
     * resolves each to the highest available resolution via the API.
     */
    protected function scrapeWikipedia($url, $ctx, &$notes = array()) {
        // Fetch the page HTML first
        $html = false;
        if (function_exists('curl_init')) {
            $ch = curl_init($url);
            curl_setopt_array($ch, array(
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_FOLLOWLOCATION => true,
                CURLOPT_TIMEOUT        => 15,
                CURLOPT_SSL_VERIFYPEER => false,
                CURLOPT_USERAGENT      => 'MediaPlus/DokuWiki (wiki image scraper)',
                CURLOPT_HTTPHEADER     => array(
                    'Accept: text/html,*/*',
                ),
            ));
            $html = curl_exec($ch);
            curl_close($ch);
        }
        if ($html === false) {
            $html = @file_get_contents($url, false, $ctx);
        }
        if ($html === false) return array();

        // Extract all image URLs from the page
        $rawUrls = array();
        preg_match_all('/<img\s[^>]*src=["\']([^"\']+)["\']/i', $html, $matches);
        foreach ($matches[1] as $src) $rawUrls[] = $src;
        preg_match_all('/srcset=["\']([^"\']+)["\']/i', $html, $matches);
        foreach ($matches[1] as $srcset) {
            foreach (explode(',', $srcset) as $part) {
                $pieces = preg_split('/\s+/', trim($part));
                if (!empty($pieces[0])) $rawUrls[] = $pieces[0];
            }
        }

        // Normalize and deduplicate — group by original filename
        $imageExts = array('jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'tif', 'tiff');
        $skipPatterns = array('icon', 'logo', 'sprite', 'arrow', 'button', 'Ambox', 'Edit-clear', 'Question_book',
            'Text-x', 'Disambig', 'Folder_Hexagonal', 'Flag_of_', 'Wiki_letter', 'Portal-puzzle',
            'Symbol_', 'OOjs_UI', 'Lock-', 'Semi-protection', 'Padlock');
        $fileMap = array(); // originalName => {bestUrl, bestWidth, name, ext}

        foreach ($rawUrls as $src) {
            $src = trim($src);
            if (!$src) continue;

            // Resolve protocol-relative
            if (strpos($src, '//') === 0) $src = 'https:' . $src;

            // Must be from upload.wikimedia.org
            if (strpos($src, 'upload.wikimedia.org') === false) continue;

            // Parse the URL to extract original filename
            $path = parse_url($src, PHP_URL_PATH);
            if (!$path) continue;

            // Wikipedia thumb URL format: /wikipedia/commons/thumb/a/ab/Filename.ext/NNNpx-Filename.ext
            // Direct URL format: /wikipedia/commons/a/ab/Filename.ext
            $originalName = '';
            $thumbWidth = 0;

            if (preg_match('#/thumb/.+?/(\d+)px-(.+)$#', $path, $m)) {
                $thumbWidth = (int)$m[1];
                $originalName = urldecode($m[2]);
            } elseif (preg_match('#/(?:commons|[a-z]{2})/[0-9a-f]/[0-9a-f]{2}/(.+)$#', $path, $m)) {
                $originalName = urldecode($m[1]);
                $thumbWidth = 99999; // Full resolution
            } else {
                $originalName = urldecode(basename($path));
                $thumbWidth = 1;
            }

            if (!$originalName) continue;

            // Check extension
            $ext = strtolower(pathinfo($originalName, PATHINFO_EXTENSION));
            if (!in_array($ext, $imageExts)) continue;

            // Skip UI/icons/navigation images
            $skip = false;
            foreach ($skipPatterns as $pat) {
                if (stripos($originalName, $pat) !== false) { $skip = true; break; }
            }
            if ($skip) continue;

            // Skip tiny images (likely icons) — only if we know the width
            if ($thumbWidth > 0 && $thumbWidth < 40) continue;

            // Keep the highest resolution version
            if (!isset($fileMap[$originalName]) || $thumbWidth > $fileMap[$originalName]['width']) {
                $fileMap[$originalName] = array(
                    'src'   => $src,
                    'width' => $thumbWidth,
                    'name'  => $originalName,
                    'ext'   => $ext,
                );
            }
        }

        // Now try to upgrade each to full resolution via Wikimedia API
        $filenames = array_keys($fileMap);
        $notes[] = 'Found ' . count($filenames) . ' unique images on Wikipedia page';

        if (!empty($filenames)) {
            // Batch query the API (max 50 at a time)
            $batches = array_chunk($filenames, 50);
            foreach ($batches as $batch) {
                $titles = implode('|', array_map(function ($f) { return 'File:' . $f; }, $batch));
                $apiUrl = 'https://commons.wikimedia.org/w/api.php?action=query&titles=' .
                    urlencode($titles) . '&prop=imageinfo&iiprop=url|size&format=json';

                $apiJson = false;
                if (function_exists('curl_init')) {
                    $ch = curl_init($apiUrl);
                    curl_setopt_array($ch, array(
                        CURLOPT_RETURNTRANSFER => true,
                        CURLOPT_TIMEOUT        => 10,
                        CURLOPT_SSL_VERIFYPEER => false,
                        CURLOPT_USERAGENT      => 'MediaPlus/DokuWiki (wiki image scraper)',
                    ));
                    $apiJson = curl_exec($ch);
                    curl_close($ch);
                }
                if ($apiJson === false) {
                    $apiJson = @file_get_contents($apiUrl, false, $ctx);
                }

                if ($apiJson !== false) {
                    $apiData = json_decode($apiJson, true);
                    if (!empty($apiData['query']['pages'])) {
                        foreach ($apiData['query']['pages'] as $page) {
                            if (empty($page['imageinfo'][0]['url'])) continue;
                            $info = $page['imageinfo'][0];
                            $pageTitle = isset($page['title']) ? preg_replace('/^File:/', '', $page['title']) : '';

                            // Match back to our fileMap
                            if ($pageTitle && isset($fileMap[$pageTitle])) {
                                $fileMap[$pageTitle]['src'] = $info['url'];
                                $fileMap[$pageTitle]['width'] = $info['width'] ?? 99999;
                                if (!empty($info['width']) && !empty($info['height'])) {
                                    $fileMap[$pageTitle]['dimensions'] = $info['width'] . 'x' . $info['height'];
                                }
                            }
                        }
                    }
                }
            }
        }

        // Build final image list
        $images = array();
        foreach ($fileMap as $originalName => $data) {
            $img = array(
                'src'  => $data['src'],
                'name' => $data['name'],
                'ext'  => $data['ext'],
            );
            if (!empty($data['dimensions'])) {
                $parts = explode('x', $data['dimensions']);
                $img['width'] = (int)$parts[0];
                $img['height'] = (int)$parts[1];
            }
            $images[] = $img;
        }

        $notes[] = 'Wikipedia scraper returning ' . count($images) . ' images';
        return $images;
    }

    /**
     * Generic HTML image scraper — extracts images from any web page.
     */
    protected function scrapeGenericHtml($url, $ctx) {
        // Try cURL first for better compatibility
        $html = false;
        if (function_exists('curl_init')) {
            $ch = curl_init($url);
            curl_setopt_array($ch, array(
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_FOLLOWLOCATION => true,
                CURLOPT_MAXREDIRS      => 5,
                CURLOPT_TIMEOUT        => 15,
                CURLOPT_SSL_VERIFYPEER => false,
                CURLOPT_USERAGENT      => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
                CURLOPT_HTTPHEADER     => array(
                    'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language: en-US,en;q=0.5',
                ),
            ));
            $response = curl_exec($ch);
            $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);
            if ($response !== false && $httpCode >= 200 && $httpCode < 400) $html = $response;
        }
        if ($html === false) {
            $html = @file_get_contents($url, false, $ctx);
        }
        if ($html === false) return array();

        // Parse the base URL for resolving relative paths
        $parsed = parse_url($url);
        $baseUrl = $parsed['scheme'] . '://' . $parsed['host'];
        if (!empty($parsed['port'])) $baseUrl .= ':' . $parsed['port'];
        $basePath = isset($parsed['path']) ? dirname($parsed['path']) : '';

        // Check for <base href="..."> tag
        if (preg_match('/<base\s+href=["\']([^"\']+)["\']/i', $html, $baseMatch)) {
            $baseHref = $baseMatch[1];
            if (preg_match('/^https?:\/\//i', $baseHref)) {
                $parsedBase = parse_url($baseHref);
                $baseUrl = $parsedBase['scheme'] . '://' . $parsedBase['host'];
                if (!empty($parsedBase['port'])) $baseUrl .= ':' . $parsedBase['port'];
                $basePath = isset($parsedBase['path']) ? dirname($parsedBase['path']) : '';
            }
        }

        $imageUrls = array();

        // <img> tags
        preg_match_all('/<img\s[^>]*src=["\']([^"\']+)["\']/i', $html, $matches);
        foreach ($matches[1] as $src) { $imageUrls[] = $src; }

        // srcset
        preg_match_all('/srcset=["\']([^"\']+)["\']/i', $html, $matches);
        foreach ($matches[1] as $srcset) {
            foreach (explode(',', $srcset) as $part) {
                $pieces = preg_split('/\s+/', trim($part));
                if (!empty($pieces[0])) $imageUrls[] = $pieces[0];
            }
        }

        // og:image
        preg_match_all('/<meta\s[^>]*content=["\']([^"\']+)["\']\s[^>]*property=["\']og:image["\']/i', $html, $matches);
        foreach ($matches[1] as $src) { $imageUrls[] = $src; }
        preg_match_all('/<meta\s[^>]*property=["\']og:image["\']\s[^>]*content=["\']([^"\']+)["\']/i', $html, $matches);
        foreach ($matches[1] as $src) { $imageUrls[] = $src; }

        // CSS background-image
        preg_match_all('/background-image:\s*url\(["\']?([^"\')\s]+)["\']?\)/i', $html, $matches);
        foreach ($matches[1] as $src) { $imageUrls[] = $src; }

        // Resolve and deduplicate
        $seen = array();
        $images = array();
        $imageExts = array('jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico', 'tiff', 'tif');

        foreach ($imageUrls as $src) {
            $src = trim($src);
            if (!$src || strpos($src, 'data:') === 0) continue;

            if (preg_match('/^\/\//', $src)) {
                $src = $parsed['scheme'] . ':' . $src;
            } elseif (preg_match('/^\//', $src)) {
                $src = $baseUrl . $src;
            } elseif (!preg_match('/^https?:\/\//i', $src)) {
                $src = $baseUrl . $basePath . '/' . $src;
            }

            if (isset($seen[$src])) continue;
            $seen[$src] = true;

            $urlPath = parse_url($src, PHP_URL_PATH);
            $name = $urlPath ? basename($urlPath) : 'image_' . count($images);
            $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
            if (!in_array($ext, $imageExts)) continue;
            if (preg_match('/^(pixel|spacer|blank|tracking|beacon)\./i', $name)) continue;

            $images[] = array('src' => $src, 'name' => $name, 'ext' => $ext);
        }

        return $images;
    }

    /**
     * Download scraped images from their URLs and save them to the specified namespace.
     */
    protected function ajaxScrapeUpload() {
        global $INPUT;

        $urls = $INPUT->arr('urls');
        $ns = cleanID($INPUT->str('ns', ''));

        if (empty($urls)) {
            $this->ajaxError(400, 'No URLs provided');
            return;
        }

        if (auth_quickaclcheck($ns . ':*') < AUTH_UPLOAD) {
            $this->ajaxError(403, $this->getLang('error_permission'));
            return;
        }

        $ctx = stream_context_create(array(
            'http' => array(
                'timeout' => 30,
                'user_agent' => 'MediaPlus/DokuWiki Image Scraper',
            ),
            'ssl' => array(
                'verify_peer' => false,
                'verify_peer_name' => false,
            ),
        ));

        $results = array();
        foreach ($urls as $url) {
            $url = trim($url);
            if (!preg_match('/^https?:\/\//i', $url)) {
                $results[] = array('url' => $url, 'success' => false, 'error' => 'Invalid URL');
                continue;
            }

            // Extract and sanitize filename
            $urlPath = parse_url($url, PHP_URL_PATH);
            $name = $urlPath ? basename($urlPath) : 'image_' . count($results) . '.jpg';
            $name = cleanID($name);
            if (!$name) $name = 'scraped_' . count($results);

            // Ensure it has an extension
            if (!pathinfo($name, PATHINFO_EXTENSION)) $name .= '.jpg';

            $mediaId = $ns ? $ns . ':' . $name : $name;

            // Download the image — try cURL first (handles Reddit/Imgur blocks)
            $data = false;
            $isWiki = (strpos($url, 'wikimedia.org') !== false || strpos($url, 'wikipedia.org') !== false);
            if (function_exists('curl_init')) {
                $ch = curl_init($url);
                $headers = array();
                if ($isWiki) {
                    $headers[] = 'Referer: https://en.wikipedia.org/';
                }
                curl_setopt_array($ch, array(
                    CURLOPT_RETURNTRANSFER => true,
                    CURLOPT_FOLLOWLOCATION => true,
                    CURLOPT_MAXREDIRS      => 5,
                    CURLOPT_TIMEOUT        => 30,
                    CURLOPT_SSL_VERIFYPEER => false,
                    CURLOPT_USERAGENT      => $isWiki
                        ? 'MediaPlus/DokuWiki (wiki image scraper)'
                        : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
                    CURLOPT_HTTPHEADER     => $headers,
                ));
                $data = curl_exec($ch);
                $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
                $dlErr = curl_error($ch);
                curl_close($ch);
                if ($httpCode < 200 || $httpCode >= 400) {
                    $data = false;
                }
            }
            if ($data === false) {
                $dlCtx = $ctx;
                if ($isWiki) {
                    $dlCtx = stream_context_create(array(
                        'http' => array(
                            'timeout' => 30,
                            'user_agent' => 'MediaPlus/DokuWiki (wiki image scraper)',
                            'header' => "Referer: https://en.wikipedia.org/\r\n",
                        ),
                        'ssl' => array('verify_peer' => false, 'verify_peer_name' => false),
                    ));
                }
                $data = @file_get_contents($url, false, $dlCtx);
            }
            if ($data === false) {
                $errMsg = 'Download failed';
                if (!empty($dlErr)) $errMsg .= ' (' . $dlErr . ')';
                elseif (!empty($httpCode)) $errMsg .= ' (HTTP ' . $httpCode . ')';
                $results[] = array('url' => $url, 'success' => false, 'error' => $errMsg);
                continue;
            }

            // Verify it looks like an image (basic check)
            if (strlen($data) < 100) {
                $results[] = array('url' => $url, 'success' => false, 'error' => 'Too small — likely not an image');
                continue;
            }

            $destFile = mediaFN($mediaId);
            io_makeFileDir($destFile);

            // Don't overwrite existing files — increment name
            $counter = 0;
            while (file_exists($destFile)) {
                $counter++;
                $base = pathinfo($name, PATHINFO_FILENAME);
                $ext = pathinfo($name, PATHINFO_EXTENSION);
                $newName = $base . '_' . $counter . '.' . $ext;
                $mediaId = $ns ? $ns . ':' . $newName : $newName;
                $destFile = mediaFN($mediaId);
            }

            if (file_put_contents($destFile, $data) !== false) {
                chmod($destFile, 0644);
                addMediaLogEntry(time(), $mediaId, DOKU_CHANGE_TYPE_CREATE, 'Scraped from ' . parse_url($url, PHP_URL_HOST));
                $results[] = array('url' => $url, 'success' => true, 'id' => $mediaId, 'name' => noNS($mediaId));
            } else {
                $results[] = array('url' => $url, 'success' => false, 'error' => 'Write failed');
            }
        }

        $this->ajaxSuccess(array('results' => $results));
    }

    /**
     * Generate a short-lived token for a batch zip download.
     * Accepts an array of media IDs, validates read access for each.
     */
    protected function ajaxBatchDlToken() {
        global $INPUT;

        $ids = $INPUT->arr('ids');
        if (empty($ids)) {
            $this->ajaxError(400, 'No files specified');
            return;
        }

        // Validate all IDs — clean and check access, expand directories
        $validIds = array();
        foreach ($ids as $raw) {
            $id = cleanID($raw);
            if (!$id) continue;
            if (auth_quickaclcheck($id) < AUTH_READ) continue;

            $file = mediaFN($id);
            if (file_exists($file)) {
                // It's a file
                $validIds[] = $id;
            } else {
                // It might be a namespace/directory — collect all files within it
                $this->collectMediaInNamespace($id, $validIds);
            }
        }

        if (empty($validIds)) {
            $this->ajaxError(403, 'No accessible files');
            return;
        }

        // Deduplicate
        $validIds = array_unique($validIds);

        $tokenDir = dirname(getCacheName('mediaplus_dl_tokens', '.dir')) . '/mediaplus_tokens/';
        io_mkdir_p($tokenDir);

        $token = bin2hex(random_bytes(16));
        io_saveFile($tokenDir . $token . '.json', json_encode(array(
            'type'   => 'batch_download',
            'ids'    => array_values($validIds),
            'expiry' => time() + 120,
            'user'   => $_SERVER['REMOTE_USER'] ?: '',
        )));

        $dlUrl = DOKU_URL . 'doku.php?do=mediaplus_batch_dl'
               . '&token=' . rawurlencode($token);

        $this->ajaxSuccess(array('url' => $dlUrl, 'count' => count($validIds)));
    }

    /**
     * Recursively collect all media file IDs within a namespace.
     */
    protected function collectMediaInNamespace($ns, &$ids, $depth = 0) {
        global $conf;
        if ($depth > 15 || count($ids) > 500) return;

        $dir = $conf['mediadir'] . '/' . utf8_encodeFN(str_replace(':', '/', $ns));
        if (!is_dir($dir)) return;

        $entries = scandir($dir);
        foreach ($entries as $entry) {
            if ($entry[0] === '.') continue;
            $path = $dir . '/' . $entry;
            $childId = $ns . ':' . utf8_decodeFN($entry);

            if (is_dir($path)) {
                $this->collectMediaInNamespace($childId, $ids, $depth + 1);
            } else {
                $cleanId = cleanID($childId);
                if (auth_quickaclcheck($cleanId) >= AUTH_READ) {
                    $ids[] = $cleanId;
                }
            }
        }
    }

    /**
     * Download token: 2 min, single-use. Upload token: 30 min, single-use.
     */
    protected function ajaxDlToken() {
        global $INPUT;

        $mediaId = cleanID($INPUT->str('media'));
        if (!$mediaId) {
            $this->ajaxError(400, 'Missing media ID');
            return;
        }

        // Check the user has read access
        if (auth_quickaclcheck($mediaId) < AUTH_READ) {
            $this->ajaxError(403, 'Access denied');
            return;
        }

        // Check the file exists
        $file = mediaFN($mediaId);
        if (!file_exists($file)) {
            $this->ajaxError(404, 'File not found');
            return;
        }

        // Check write access for the upload token
        $canUpload = auth_quickaclcheck($mediaId) >= AUTH_UPLOAD;

        $tokenDir = dirname(getCacheName('mediaplus_dl_tokens', '.dir')) . '/mediaplus_tokens/';
        io_mkdir_p($tokenDir);

        // Generate download token (2 min)
        $dlToken = bin2hex(random_bytes(16));
        io_saveFile($tokenDir . $dlToken . '.json', json_encode(array(
            'type'   => 'download',
            'media'  => $mediaId,
            'expiry' => time() + 120,
            'user'   => $_SERVER['REMOTE_USER'] ?: '',
        )));

        $dlUrl = DOKU_URL . 'doku.php?do=mediaplus_dl'
               . '&token=' . rawurlencode($dlToken)
               . '&media=' . rawurlencode($mediaId);

        $result = array('url' => $dlUrl, 'token' => $dlToken);

        // Generate upload token (30 min) if user has write permission
        if ($canUpload) {
            $ulToken = bin2hex(random_bytes(16));
            io_saveFile($tokenDir . $ulToken . '.json', json_encode(array(
                'type'   => 'upload',
                'media'  => $mediaId,
                'expiry' => time() + 1800,
                'user'   => $_SERVER['REMOTE_USER'] ?: '',
            )));

            $ulUrl = DOKU_URL . 'doku.php?do=mediaplus_ul'
                   . '&token=' . rawurlencode($ulToken)
                   . '&media=' . rawurlencode($mediaId);

            $result['uploadUrl'] = $ulUrl;
            $result['uploadToken'] = $ulToken;
        }

        $this->ajaxSuccess($result);
    }

    /**
     * Handle token-based direct file download for external editors.
     * Intercepts ?do=mediaplus_dl&token=xxx&media=yyy before normal action processing.
     */
    public function handleTokenDownload(Event $event, $param) {
        global $INPUT;

        $do = $INPUT->str('do');
        if ($do !== 'mediaplus_dl' && $do !== 'mediaplus_ul' && $do !== 'mediaplus_batch_dl' && $do !== 'mediaplus_zipfile') {
            return;
        }

        // Stop DokuWiki from processing any further — we handle the entire response
        $event->preventDefault();
        $event->stopPropagation();

        // Clear any output buffers DokuWiki may have started
        while (ob_get_level()) ob_end_clean();

        if ($do === 'mediaplus_dl') {
            $this->serveTokenDownload($INPUT);
        } elseif ($do === 'mediaplus_ul') {
            $this->handleTokenUpload($INPUT);
        } elseif ($do === 'mediaplus_batch_dl') {
            $this->serveBatchDownload($INPUT);
        } elseif ($do === 'mediaplus_zipfile') {
            $this->serveZipFile($INPUT);
        }
    }

    /**
     * Serve a single file from inside a zip — clean binary output via direct URL.
     * URL: ?do=mediaplus_zipfile&media=ID&entry=PATH[&download=1]
     */
    protected function serveZipFile($INPUT) {
        $mediaId = cleanID($INPUT->str('media'));
        $entryPath = $INPUT->str('entry');
        $download = $INPUT->bool('download');

        if (!$mediaId || !$entryPath) {
            http_response_code(400);
            echo 'Missing media or entry';
            exit;
        }

        if (auth_quickaclcheck($mediaId) < AUTH_READ) {
            http_response_code(403);
            echo 'Permission denied';
            exit;
        }

        $file = mediaFN($mediaId);
        if (!file_exists($file)) {
            http_response_code(404);
            echo 'File not found';
            exit;
        }

        $zip = $this->openZipReadonly($file);
        if (is_string($zip)) {
            http_response_code(500);
            echo 'Cannot open zip: ' . $zip;
            exit;
        }

        $data = $zip->getFromName($entryPath);
        $zip->close();

        if ($data === false) {
            http_response_code(404);
            echo 'Entry not found in zip';
            exit;
        }

        $ext = strtolower(pathinfo($entryPath, PATHINFO_EXTENSION));
        $mimeMap = array(
            'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png',
            'gif' => 'image/gif', 'webp' => 'image/webp', 'bmp' => 'image/bmp',
            'svg' => 'image/svg+xml', 'ico' => 'image/x-icon',
            'pdf' => 'application/pdf',
            'txt' => 'text/plain', 'md' => 'text/plain', 'csv' => 'text/csv',
            'html' => 'text/html', 'htm' => 'text/html', 'xml' => 'text/xml',
            'json' => 'application/json', 'css' => 'text/css', 'js' => 'application/javascript',
            'mp4' => 'video/mp4', 'webm' => 'video/webm', 'mov' => 'video/quicktime',
            'avi' => 'video/x-msvideo', 'mkv' => 'video/x-matroska',
            'mp3' => 'audio/mpeg', 'ogg' => 'audio/ogg', 'wav' => 'audio/wav',
            'flac' => 'audio/flac', 'aac' => 'audio/aac',
        );
        $mime = isset($mimeMap[$ext]) ? $mimeMap[$ext] : 'application/octet-stream';
        $filename = basename($entryPath);
        $total = strlen($data);

        header('Content-Type: ' . $mime);
        header('Accept-Ranges: bytes');
        header('Cache-Control: private, max-age=3600');

        if ($download) {
            header('Content-Disposition: attachment; filename="' . $filename . '"');
        } else {
            header('Content-Disposition: inline; filename="' . $filename . '"');
        }

        // Handle Range requests for video/audio seeking
        if (isset($_SERVER['HTTP_RANGE'])) {
            $range = $_SERVER['HTTP_RANGE'];
            if (preg_match('/bytes=(\d*)-(\d*)/', $range, $m)) {
                $start = $m[1] !== '' ? (int)$m[1] : 0;
                $end = $m[2] !== '' ? (int)$m[2] : $total - 1;
                if ($start >= $total) $start = $total - 1;
                if ($end >= $total) $end = $total - 1;
                $length = $end - $start + 1;

                http_response_code(206);
                header('Content-Range: bytes ' . $start . '-' . $end . '/' . $total);
                header('Content-Length: ' . $length);
                echo substr($data, $start, $length);
                exit;
            }
        }

        header('Content-Length: ' . $total);
        echo $data;
        exit;
    }

    /**
     * Serve a file using a single-use download token.
     */
    protected function serveTokenDownload($INPUT) {
        $token   = $INPUT->str('token');
        $mediaId = cleanID($INPUT->str('media'));

        if (!$token || !$mediaId) {
            http_response_code(400);
            echo 'Missing parameters';
            exit;
        }

        $data = $this->consumeToken($token, 'download', $mediaId);
        if (is_string($data)) {
            http_response_code(403);
            echo $data;
            exit;
        }

        $file = mediaFN($mediaId);
        if (!file_exists($file)) {
            http_response_code(404);
            echo 'File not found';
            exit;
        }

        $mime = mimetype($file, true);
        $mimeType = $mime[1] ?: 'application/octet-stream';
        $fileName = noNS($mediaId);

        header('Content-Type: ' . $mimeType);
        header('Content-Disposition: attachment; filename="' . $fileName . '"');
        header('Content-Length: ' . filesize($file));
        header('Cache-Control: no-store');
        header('X-MediaPlus-Token: consumed');

        readfile($file);
        exit;
    }

    /**
     * Serve a zip file containing multiple media files using a batch download token.
     */
    protected function serveBatchDownload($INPUT) {
        global $conf;
        $token = $INPUT->str('token');

        if (!$token) {
            http_response_code(400);
            echo 'Missing token';
            exit;
        }

        // Look up and consume the token
        $tokenDir = dirname(getCacheName('mediaplus_dl_tokens', '.dir')) . '/mediaplus_tokens/';
        $tokenFile = $tokenDir . $token . '.json';

        if (!file_exists($tokenFile)) {
            http_response_code(403);
            echo 'Invalid or expired token';
            exit;
        }

        $data = json_decode(io_readFile($tokenFile, false), true);
        @unlink($tokenFile);

        if (!$data || empty($data['ids']) || empty($data['expiry'])) {
            http_response_code(403);
            echo 'Invalid token data';
            exit;
        }

        if (time() > $data['expiry']) {
            http_response_code(403);
            echo 'Token expired';
            exit;
        }

        if (($data['type'] ?? '') !== 'batch_download') {
            http_response_code(403);
            echo 'Wrong token type';
            exit;
        }

        $ids = $data['ids'];

        // Create a temporary zip file
        $tmpZip = tempnam(sys_get_temp_dir(), 'mediaplus_batch_');
        $zip = new \ZipArchive();
        if ($zip->open($tmpZip, \ZipArchive::OVERWRITE) !== true) {
            http_response_code(500);
            echo 'Failed to create zip';
            exit;
        }

        $added = 0;
        foreach ($ids as $id) {
            $file = mediaFN($id);
            if (!file_exists($file)) continue;
            // Use the full media path as the zip entry name (colons → slashes)
            $entryName = str_replace(':', '/', $id);
            $zip->addFile($file, $entryName);
            $added++;
        }

        $zip->close();

        if ($added === 0) {
            @unlink($tmpZip);
            http_response_code(404);
            echo 'No files found';
            exit;
        }

        // Build a nice filename
        // Build a nice filename from the site name
        $siteName = '';
        if (!empty($conf['title'])) {
            $siteName = $conf['title'];
        } elseif (!empty($_SERVER['SERVER_NAME'])) {
            $siteName = $_SERVER['SERVER_NAME'];
        } else {
            $siteName = 'media';
        }
        $siteName = preg_replace('/[^\w\-]/', '_', $siteName);
        $siteName = trim(preg_replace('/_+/', '_', $siteName), '_');
        $zipName = $siteName . '_' . date('Ymd_His') . '_' . $added . 'files.zip';

        header('Content-Type: application/zip');
        header('Content-Disposition: attachment; filename="' . $zipName . '"');
        header('Content-Length: ' . filesize($tmpZip));
        header('Cache-Control: no-store');

        readfile($tmpZip);
        @unlink($tmpZip);
        exit;
    }

    /**
     * Accept an uploaded file using a single-use upload token.
     * Replaces the existing media file in-place.
     */
    protected function handleTokenUpload($INPUT) {
        $token   = $INPUT->str('token');
        $mediaId = cleanID($INPUT->str('media'));

        if (!$token || !$mediaId) {
            http_response_code(400);
            header('Content-Type: application/json');
            echo json_encode(array('error' => 'Missing parameters'));
            exit;
        }

        $data = $this->consumeToken($token, 'upload', $mediaId);
        if (is_string($data)) {
            http_response_code(403);
            header('Content-Type: application/json');
            echo json_encode(array('error' => $data));
            exit;
        }

        // Check for uploaded file
        if (empty($_FILES['file']) || $_FILES['file']['error'] !== UPLOAD_ERR_OK) {
            $code = isset($_FILES['file']) ? $_FILES['file']['error'] : -1;
            http_response_code(400);
            header('Content-Type: application/json');
            echo json_encode(array('error' => 'No file uploaded or upload error (code ' . $code . ')'));
            exit;
        }

        $tmpFile = $_FILES['file']['tmp_name'];
        $destFile = mediaFN($mediaId);

        // Verify destination directory exists
        $destDir = dirname($destFile);
        if (!is_dir($destDir)) {
            http_response_code(500);
            header('Content-Type: application/json');
            echo json_encode(array('error' => 'Destination directory missing'));
            exit;
        }

        // Create old revision before overwriting (DokuWiki media revisions)
        if (file_exists($destFile)) {
            media_saveOldRevision($mediaId);
        }

        // Move uploaded file into place
        if (!move_uploaded_file($tmpFile, $destFile)) {
            http_response_code(500);
            header('Content-Type: application/json');
            echo json_encode(array('error' => 'Failed to save file'));
            exit;
        }

        // Fix permissions
        chmod($destFile, 0644);

        // Log the change
        $user = $data['user'] ?: 'external';
        addMediaLogEntry(time(), $mediaId, DOKU_CHANGE_TYPE_EDIT,
            'Updated via external editor (' . $user . ')');

        header('Content-Type: application/json');
        echo json_encode(array(
            'success' => true,
            'media'   => $mediaId,
            'size'    => filesize($destFile),
            'message' => 'File replaced successfully',
        ));
        exit;
    }

    /**
     * Validate and consume a single-use token.
     * Returns the token data array on success, or an error string on failure.
     *
     * @param string $token
     * @param string $expectedType  'download' or 'upload'
     * @param string $mediaId
     * @return array|string
     */
    protected function consumeToken($token, $expectedType, $mediaId) {
        $tokenDir = dirname(getCacheName('mediaplus_dl_tokens', '.dir')) . '/mediaplus_tokens/';
        $tokenFile = $tokenDir . $token . '.json';

        if (!file_exists($tokenFile)) {
            return 'Invalid or expired token';
        }

        $data = json_decode(io_readFile($tokenFile, false), true);

        // Delete immediately (single use)
        @unlink($tokenFile);

        if (!$data || empty($data['media']) || empty($data['expiry'])) {
            return 'Invalid token data';
        }

        if (time() > $data['expiry']) {
            return 'Token expired';
        }

        if ($data['media'] !== $mediaId) {
            return 'Token/media mismatch';
        }

        if (isset($data['type']) && $data['type'] !== $expectedType) {
            return 'Wrong token type';
        }

        return $data;
    }

    /**
     * Get the maximum upload size allowed by PHP configuration.
     * Returns the minimum of upload_max_filesize and post_max_size in bytes.
     *
     * @return int
     */
    protected function getPhpUploadMaxSize() {
        $parseSize = function ($val) {
            $val = trim($val);
            $last = strtolower(substr($val, -1));
            $num = (int)$val;
            switch ($last) {
                case 'g': $num *= 1024;
                // fall through
                case 'm': $num *= 1024;
                // fall through
                case 'k': $num *= 1024;
            }
            return $num;
        };

        $uploadMax = $parseSize(ini_get('upload_max_filesize'));
        $postMax   = $parseSize(ini_get('post_max_size'));

        // post_max_size of 0 means unlimited
        if ($postMax === 0) return $uploadMax;

        return min($uploadMax, $postMax);
    }

    /**
     * Send JSON success response
     */
    protected function ajaxSuccess($data) {
        header('Content-Type: application/json');
        echo json_encode(array_merge(array('success' => true), $data), JSON_HEX_TAG | JSON_HEX_AMP);
    }

    /**
     * Send JSON error response
     */
    protected function ajaxError($code, $message) {
        header('Content-Type: application/json');
        http_response_code($code);
        echo json_encode(array('success' => false, 'error' => $message), JSON_HEX_TAG | JSON_HEX_AMP);
    }
}
