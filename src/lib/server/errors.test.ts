import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDsn, reportError, resetReported, sentryEvent, stackFrames } from './errors';

describe('parseDsn', () => {
	it('works out where to send events', () => {
		expect(parseDsn('https://abc123@o42.ingest.sentry.io/7001')).toEqual({
			url: 'https://o42.ingest.sentry.io/api/7001/envelope/',
			key: 'abc123',
			raw: 'https://abc123@o42.ingest.sentry.io/7001'
		});
	});
	it('ignores a missing or broken DSN', () => {
		expect(parseDsn(undefined)).toBeNull();
		expect(parseDsn('')).toBeNull();
		expect(parseDsn('not a url')).toBeNull();
		expect(parseDsn('https://o42.ingest.sentry.io/7001')).toBeNull();
		expect(parseDsn('https://abc@o42.ingest.sentry.io/')).toBeNull();
	});
});

describe('stackFrames', () => {
	it('reads V8 stack lines, oldest first, and marks our own code', () => {
		const stack = [
			'Error: boom',
			'    at load (/app/build/server/chunks/page.js:10:5)',
			'    at async /app/node_modules/@sveltejs/kit/index.js:200:12',
			'    at node:internal/process/task_queues:95:5'
		].join('\n');
		expect(stackFrames(stack)).toEqual([
			{ function: undefined, filename: 'node:internal/process/task_queues', lineno: 95, colno: 5, in_app: false },
			{ function: undefined, filename: '/app/node_modules/@sveltejs/kit/index.js', lineno: 200, colno: 12, in_app: false },
			{ function: 'load', filename: '/app/build/server/chunks/page.js', lineno: 10, colno: 5, in_app: true }
		]);
	});
});

describe('sentryEvent', () => {
	it('names the route and user id, never a URL or email', () => {
		const e = sentryEvent(new TypeError('nope'), { source: 'request', route: '/s/[token]', method: 'GET', userId: 'u1' });
		expect(e.exception.values[0]).toMatchObject({ type: 'TypeError', value: 'nope' });
		expect(e.tags).toMatchObject({ source: 'request', route: '/s/[token]', method: 'GET' });
		expect(e.user).toEqual({ id: 'u1' });
		expect(e.event_id).toMatch(/^[0-9a-f]{32}$/);
		expect(JSON.stringify(e)).not.toMatch(/@|https?:/);
	});
	it('copes with things that aren’t Errors', () => {
		expect(sentryEvent('plain', { source: 'x' }).exception.values[0].value).toBe('plain');
		expect(sentryEvent({ code: 1 }, { source: 'x' }).exception.values[0].value).toBe('{"code":1}');
	});
});

describe('reportError', () => {
	const fetchMock = vi.fn();
	beforeEach(() => {
		resetReported();
		fetchMock.mockReset().mockResolvedValue(new Response('{}'));
		vi.stubGlobal('fetch', fetchMock);
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
	});

	it('only logs when SENTRY_DSN isn’t set', async () => {
		vi.stubEnv('SENTRY_DSN', '');
		await reportError(new Error('boom'), { source: 'request' });
		expect(fetchMock).not.toHaveBeenCalled();
		expect(console.error).toHaveBeenCalled();
	});

	it('sends an envelope to Sentry, once a minute per error', async () => {
		vi.stubEnv('SENTRY_DSN', 'https://k3y@sentry.example/9');
		await reportError(new Error('boom'), { source: 'reminders', extra: { kind: 'list' } });
		await reportError(new Error('boom'), { source: 'reminders', extra: { kind: 'list' } });
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('https://sentry.example/api/9/envelope/');
		expect(init.headers['x-sentry-auth']).toContain('sentry_key=k3y');
		const [head, item, event] = String(init.body).split('\n').map((l) => JSON.parse(l));
		expect(head.event_id).toBe(event.event_id);
		expect(item).toEqual({ type: 'event' });
		expect(event).toMatchObject({ logger: 'reminders', extra: { kind: 'list' } });

		await reportError(new Error('another'), { source: 'reminders' });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('never throws, even when Sentry can’t be reached', async () => {
		vi.stubEnv('SENTRY_DSN', 'https://k3y@sentry.example/9');
		fetchMock.mockRejectedValue(new Error('offline'));
		await expect(reportError(new Error('boom'), { source: 'prices' })).resolves.toBeUndefined();
	});
});
