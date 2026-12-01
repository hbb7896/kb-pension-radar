// Legacy root Service Worker cleanup: unregisters root scope ('/') so /1r and /kb-etf run as independent PWAs
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    self.registration.unregister().then(() => self.clients.claim())
  );
});
