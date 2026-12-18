/* Cache the application shell and its own assets only. User documents stay out of Cache Storage. */
const SCOPE = self.registration.scope;
const PREFIX = 'payslip-decoder:' + SCOPE + ':';
const VERSION = PREFIX + '9223b4e88f1d';
const CORE = ["./","./index.html","./manifest.en.webmanifest","./manifest.fr.webmanifest","./icons/apple-touch-icon.png","./icons/favicon-32.png","./icons/icon-192.png","./icons/icon-512.png","./icons/maskable-192.png","./icons/maskable-512.png","./vendor/pdfjs-6.5.438/pdf.min.mjs","./vendor/pdfjs-6.5.438/pdf.worker.min.mjs"];
const page = (url) => url === SCOPE || url === SCOPE + 'index.html';
const assets = new Set(CORE.map((path) => new URL(path, SCOPE).href).filter((url) => !page(url)));

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

async function retire(name) {
  if (name === VERSION) return;
  if (name.startsWith(PREFIX) && /^[a-f0-9]{12}$/.test(name.slice(PREFIX.length))) return caches.delete(name);
  // Previous versions used an origin-wide key. Only migrate a legacy cache with this exact app footprint.
  if (!/^pd-[a-f0-9]{12}$/.test(name)) return;
  const cache = await caches.open(name);
  const keys = (await cache.keys()).map((r) => r.url);
  if (
    keys.includes(SCOPE) &&
    keys.includes(SCOPE + 'index.html') &&
    keys.includes(SCOPE + 'manifest.en.webmanifest') &&
    keys.includes(SCOPE + 'manifest.fr.webmanifest') &&
    keys.some((url) => url.startsWith(SCOPE + 'vendor/pdfjs-')) &&
    keys.every((url) => page(url) || assets.has(url) || url.startsWith(SCOPE + 'vendor/pdfjs-'))
  ) await caches.delete(name);
}
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((names) => Promise.all(names.map(retire))).then(() => self.clients.claim()));
});

async function navigate(req, save) {
  const cache = await caches.open(VERSION);
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 4000);
  let res;
  try {
    res = await fetch(req, { signal: abort.signal });
  } catch {
    // The network is offline or slow.
  } finally {
    clearTimeout(timeout);
  }
  if (!res || res.status >= 500)
    return (await cache.match(SCOPE)) || (await cache.match(SCOPE + 'index.html')) || res || Response.error();
  if (save && res.status === 200 && page(res.url) && /^text\/html\b/i.test(res.headers.get('Content-Type') || '')) {
    // If storage is full the fresh page is still usable.
    await cache.put(SCOPE, res.clone()).catch(() => {});
  }
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(SCOPE)) return;
  const url = new URL(req.url);
  url.search = url.hash = '';
  if (req.mode === 'navigate') {
    // A README or any other page in the same directory cannot replace the offline app.
    if (page(url.href)) e.respondWith(navigate(req, req.url === url.href));
    return;
  }
  if (assets.has(url.href))
    e.respondWith(caches.open(VERSION).then(async (cache) => (await cache.match(url.href)) || fetch(req)));
});
