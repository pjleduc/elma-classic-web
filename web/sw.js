/* Elasto Mania launcher service worker (arcade kit). The cache version is stamped by deploy/build.sh. */
importScripts('./kit/sw-core.js');
ArcadeSW({
  id: 'elma',
  build: '__BUILD__',
  shell: ['index.html', 'main.js', 'config.js', 'adapter.js', 'glue.js', 'attract.js', 'theme.css', 'manifest.webmanifest',
          'kit/kit.js', 'kit/kit.css', 'kit/fx.js', 'kit/touchpad.js'],
  static: ['icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png'],
});
