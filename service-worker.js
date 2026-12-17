const C = 'porhi-' + new URL(location).searchParams.get('v'), CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
const SHELL = ['./', 'index.html', 'app.js', 'manifest.json', 'icon.svg', CDN + 'pdf.min.js', CDN + 'pdf.worker.min.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(SHELL))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C).map(x => caches.delete(x))))));
// Network first so updates arrive; the cache covers offline use
self.addEventListener('fetch', e => e.respondWith(fetch(e.request).then(r => {
  if (r.ok) { const copy = r.clone(); caches.open(C).then(c => c.put(e.request, copy)); }
  return r;
}).catch(() => caches.match(e.request))));
