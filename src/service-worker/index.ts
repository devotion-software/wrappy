
/**
 * Minimal service worker: it only serves an offline page when a page can't be loaded.
 * Nothing else is cached, so lists and claims are always fresh from the server.
 */
import { version } from '$app/env';
import { self } from '$app/service-worker';

const sw = self;
const CACHE = `offline-${version}`;
const OFFLINE = '/offline.html';

sw.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => cache.addAll([OFFLINE, '/favicon.svg', '/favicon-dark.svg']))
			.then(() => sw.skipWaiting())
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
			.then(() => sw.clients.claim())
	);
});

sw.addEventListener('fetch', (event) => {
	if (event.request.mode !== 'navigate') return;
	event.respondWith(
		fetch(event.request).catch(async () => (await caches.match(OFFLINE)) ?? Response.error())
	);
});

// ── Notifications (see src/lib/server/push.ts) ──

interface PushPayload {
	title?: string;
	body?: string;
	url?: string;
	tag?: string;
}

sw.addEventListener('push', (event) => {
	let data: PushPayload = {};
	try {
		data = event.data?.json() ?? {};
	} catch {
		data = { body: event.data?.text() };
	}
	event.waitUntil(
		sw.registration.showNotification(data.title || 'Wrappy', {
			body: data.body,
			tag: data.tag,
			icon: '/icons/icon-192.png',
			badge: '/icons/badge-96.png',
			data: { url: data.url || '/activity' }
		})
	);
});

sw.addEventListener('notificationclick', (event) => {
	event.notification.close();
	// Only ever open pages on this site.
	const target = new URL((event.notification.data as { url?: string } | null)?.url || '/activity', sw.location.origin);
	if (target.origin !== sw.location.origin) return;
	event.waitUntil(
		sw.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
			const open = windows.find((w) => new URL(w.url).origin === target.origin);
			if (open) {
				await open.focus();
				return open.navigate(target.href);
			}
			return sw.clients.openWindow(target.href);
		})
	);
});
