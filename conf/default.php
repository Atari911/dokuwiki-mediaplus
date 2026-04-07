<?php
/**
 * Default configuration for the MediaPlus plugin
 */

$conf['default_view']   = 'grid';      // 'grid' or 'list'
$conf['grid_columns']   = 4;           // Number of columns in grid view
$conf['thumb_size']     = 120;         // Thumbnail size in pixels
$conf['upload_maxsize'] = 0;           // 0 = use DokuWiki default
$conf['enable_editor']  = 1;           // Enable image editor
$conf['enable_usage']   = 1;           // Enable usage tracking
$conf['enable_batch']   = 1;           // Enable batch operations
$conf['default_theme']  = 'tokyo';     // Default theme: tokyo, matrix, purple, atari911
$conf['external_editor'] = '';         // URI template, e.g. 'openwith:{url}' — see extras/ for setup
