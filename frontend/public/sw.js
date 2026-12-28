import { matchPrecache, precache } from 'workbox-precaching';

// Only build outputs enter Cache Storage. Never store runtime responses.
const files = self.__WB_MANIFEST;
const assets = new Set(files.map(({ url }) => new URL(url, self.location.href).href));
precache(files);
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      /^\/api(?:\/|$)/i.test(url.pathname) || request.headers.has('range') ||
      request.headers.has('authorization')) return;

  // Revalidate HTML on natural navigation. Never interrupt a running session.
  if (request.mode === 'navigate' && request.destination === 'document' &&
      !/\.[^/]+$/.test(url.pathname.replace(/^\/index\.html$/, '/'))) {
    event.respondWith(fetch(request, { cache: 'no-store' }).catch(async () =>
      (await matchPrecache('/index.html')) || Response.error()));
  } else if (assets.has(request.url) && url.pathname !== '/index.html') {
    event.respondWith(matchPrecache(request.url).then((hit) => hit || fetch(request)));
  }
});
