// Offline shell cache. Network-first so online visitors always get the fresh
// page; the cache is only the fallback when the network is unavailable.
// Bump SW_VERSION together with ?v=N on both pages (see AGENTS.md rule 7).
const SW_VERSION = 36;
const CACHE = 'frc4586-shell-v' + SW_VERSION;
const ASSETS = [
    './',
    'index.html',
    'dashboard.html',
    'styles.css?v=' + SW_VERSION,
    'shared.js?v=' + SW_VERSION,
    'app.js?v=' + SW_VERSION,
    'dashboard.js?v=' + SW_VERSION,
    'logo.png',
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE)
            .then(cache => cache.addAll(ASSETS))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;

    event.respondWith(
        fetch(req)
            .then(res => {
                if (res.ok) {
                    const copy = res.clone();
                    event.waitUntil(caches.open(CACHE).then(cache => cache.put(req, copy)));
                }
                return res;
            })
            .catch(async () => {
                const cached = await caches.match(req);
                if (cached) return cached;
                if (req.mode === 'navigate') {
                    const page = await caches.match(url.pathname.endsWith('/dashboard.html') ? 'dashboard.html' : 'index.html');
                    if (page) return page;
                }
                return Response.error();
            })
    );
});

self.addEventListener('push', event => {
    let data = {};
    try { data = event.data ? event.data.json() : {}; } catch (e) {}
    const deadline = data.kind === 'deadline';
    event.waitUntil(self.registration.showNotification('Primo · משימות', {
        body: deadline ? 'יש לך משימה שמתקרבת למועד היעד.' : 'הוקצתה לך משימה חדשה בלוח.',
        icon: 'logo.png',
        data: { url: './' },
    }));
});

self.addEventListener('notificationclick', event => {
    event.notification.close();
    event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
        const client = clients.find(item => item.url.startsWith(self.registration.scope));
        if (client) return client.focus();
        return self.clients.openWindow('./');
    }));
});
