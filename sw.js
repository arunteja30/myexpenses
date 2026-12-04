/**
 * Service Worker for Smart Expense Manager (Static PWA)
 */

const CACHE_NAME = 'expense-manager-static-v128';

const STATIC_ASSETS = [
    './',
    'index.html',
    'privacy.html',
    'manifest.json',
    'static/css/style.css',
    'static/js/app.js',
    'static/js/core/utils.js',
    'static/js/core/state.js',
    'static/icons/icon-72x72.png',
    'static/icons/icon-96x96.png',
    'static/icons/icon-128x128.png',
    'static/icons/icon-144x144.png',
    'static/icons/icon-152x152.png',
    'static/icons/icon-192x192.png',
    'static/icons/icon-384x384.png',
    'static/icons/icon-512x512.png',
    'https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css',
    'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.1/font/bootstrap-icons.css',
    'https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/js/bootstrap.bundle.min.js',
    'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js',
    'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js',
    'https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js',
    'https://www.gstatic.com/firebasejs/9.23.0/firebase-auth-compat.js',
    'https://www.gstatic.com/firebasejs/9.23.0/firebase-database-compat.js',
    'https://www.gstatic.com/firebasejs/9.23.0/firebase-messaging-compat.js'
];

// Install: Cache critical static assets
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => {
                console.log('Caching shell assets...');
                return cache.addAll(STATIC_ASSETS);
            })
            .then(() => self.skipWaiting())
            .catch(err => console.warn('PWA Asset caching notice:', err))
    );
});

// Activate: Clean up old caches
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then(keys => {
            return Promise.all(
                keys.map(key => {
                    if (key !== CACHE_NAME) {
                        console.log('Clearing old cache:', key);
                        return caches.delete(key);
                    }
                })
            );
        }).then(() => self.clients.claim())
    );
});

// Fetch: Strategy depending on request type
self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);

    // Bypass Firebase, Gemini, and local /api/* endpoints so network calls always flow through
    if (url.pathname.startsWith('/api/') ||
        url.hostname.includes('firebasedatabase.app') ||
        url.hostname.includes('identitytoolkit.googleapis.com') ||
        url.hostname.includes('securetoken.googleapis.com') ||
        url.hostname.includes('generativelanguage.googleapis.com')) {
        return;
    }

    // Skip non-GET requests
    if (event.request.method !== 'GET') return;

    // For HTML navigation requests, use Network-First, fallback to cached index.html on offline or 404
    if (event.request.mode === 'navigate') {
        event.respondWith(
            fetch(event.request)
                .then(networkResponse => {
                    if (!networkResponse || networkResponse.status === 404) {
                        return caches.match('index.html').then(res => res || caches.match('./') || networkResponse);
                    }
                    return networkResponse;
                })
                .catch(() => caches.match('index.html').then(res => res || caches.match('./')))
        );
        return;
    }

    // For local app scripts/styles, use Network-First so code updates apply immediately
    if (url.origin === self.location.origin && (url.pathname.endsWith('.js') || url.pathname.endsWith('.css'))) {
        event.respondWith(
            fetch(event.request)
                .then(networkResponse => {
                    if (networkResponse && networkResponse.status === 200) {
                        const responseClone = networkResponse.clone();
                        caches.open(CACHE_NAME).then(cache => cache.put(event.request, responseClone));
                    }
                    return networkResponse;
                })
                .catch(() => caches.match(event.request))
        );
        return;
    }

    // For other static assets (icons, CDN), use Cache-First, fallback to Network
    event.respondWith(
        caches.match(event.request).then(cachedResponse => {
            if (cachedResponse) {
                return cachedResponse;
            }
            return fetch(event.request).then(networkResponse => {
                if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
                    const responseClone = networkResponse.clone();
                    caches.open(CACHE_NAME).then(cache => {
                        cache.put(event.request, responseClone);
                    });
                }
                return networkResponse;
            });
        })
    );
});

// Background Push Notification Listener (wakes PWA even when closed)
self.addEventListener('push', (event) => {
    let payload = {};
    try {
        payload = event.data ? event.data.json() : {};
    } catch (e) {
        payload = { notification: { title: 'SpendWise', body: event.data ? event.data.text() : 'New financial alert' } };
    }

    const notif = payload.notification || payload.data || {};
    const title = notif.title || 'SpendWise Alert';
    const body = notif.body || 'You have a new update in SpendWise.';
    const targetUrl = notif.url || payload.fcmOptions?.link || './index.html';

    event.waitUntil(
        self.registration.showNotification(title, {
            body,
            icon: 'static/icons/icon-192x192.png',
            badge: 'static/icons/icon-96x96.png',
            tag: notif.tag || 'spendwise-push',
            renotify: false,
            data: { url: targetUrl }
        })
    );
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const targetUrl = (event.notification.data && event.notification.data.url) || './index.html';
    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
            for (const client of clientList) {
                if ('focus' in client) {
                    try {
                        client.postMessage({ type: 'NAVIGATE_FROM_NOTIFICATION', url: targetUrl });
                    } catch (e) {}
                    return client.focus();
                }
            }
            if (clients.openWindow) {
                return clients.openWindow(targetUrl);
            }
        })
    );
});
