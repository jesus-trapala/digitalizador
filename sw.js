// Al publicar cambios, sube este número: así el celular detecta la versión nueva.
const VERSION = '1';
const APP = `digitalizador-app-${VERSION}`;
const LIBS = 'digitalizador-libs'; // OpenCV: versión fija, no cambia

const ARCHIVOS = [
  './', 'index.html', 'estilos.css', 'manifest.webmanifest',
  'js/main.js', 'js/util.js', 'js/almacen.js', 'js/api.js', 'js/pin.js', 'js/ajustes.js',
  'js/recorte.js', 'js/captura.js', 'js/cola.js', 'js/indice.js', 'js/buscar.js',
  'lib/jspdf.umd.min.js',
  'iconos/icono-180.png', 'iconos/icono-192.png', 'iconos/icono-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(ARCHIVOS.map((a) => new Request(a, { cache: 'reload' })))));
});
self.addEventListener('message', (e) => { if (e.data === 'activar') self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('digitalizador-app-') && k !== APP) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function libreria(req) {
  const c = await caches.open(LIBS);
  const guardada = await c.match(req.url);
  if (guardada) return guardada;
  const r = await fetch(req);
  if (r.ok && r.type === 'cors') {
    const copia = r.clone();
    c.put(req.url, copia).catch(() => {});
  }
  return r;
}
async function propio(req) {
  const c = await caches.open(APP);
  const r = await c.match(req.mode === 'navigate' ? 'index.html' : req, { ignoreSearch: true });
  return r || fetch(req);
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;
  const u = new URL(request.url);
  if (u.hostname === 'cdn.jsdelivr.net') e.respondWith(libreria(request));
  else if (u.origin === location.origin) e.respondWith(propio(request));
});
