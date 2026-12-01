import { launch } from './kit/kit.js';
import config from './config.js';
import adapter from './adapter.js';
import attract from './attract.js';

launch({ config, adapter, attract });

// READY screen extra: devices that are not signed in get a SYNC SAVES button (family save on the server).
(async () => {
  try {
    const r = await fetch('/api/save', { method: 'HEAD', cache: 'no-store', credentials: 'same-origin' });
    if (r.headers.get('X-Save-Tag')) return; // already signed in
    const add = () => {
      const row = document.querySelector('.screen[data-screen="ready"] .actions');
      if (!row) return setTimeout(add, 200);
      const b = document.createElement('button');
      b.className = 'btn ghost';
      b.textContent = 'SYNC SAVES';
      b.addEventListener('click', () => { location.href = '/login'; });
      row.prepend(b);
    };
    add();
  } catch { /* offline */ }
})();
