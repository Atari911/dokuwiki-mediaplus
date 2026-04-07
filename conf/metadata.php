<?php
/**
 * Configuration metadata for the MediaPlus plugin
 */

$meta['default_view']   = array('multichoice', '_choices' => array('grid', 'list'));
$meta['grid_columns']   = array('multichoice', '_choices' => array(2, 3, 4, 5, 6));
$meta['thumb_size']     = array('numeric', '_min' => 48, '_max' => 400);
$meta['upload_maxsize'] = array('numeric', '_min' => 0);
$meta['enable_editor']  = array('onoff');
$meta['enable_usage']   = array('onoff');
$meta['enable_batch']   = array('onoff');
$meta['default_theme']  = array('multichoice', '_choices' => array('tokyo', 'matrix', 'purple', 'atari911'));
$meta['external_editor'] = array('string');
