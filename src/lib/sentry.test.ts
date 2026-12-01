import { describe, expect, it } from 'vitest';
import type { Event } from '@sentry/sveltekit';
import { scrub, scrubBreadcrumb, scrubEvent, scrubSpan, tracesSampleRate } from './sentry';

const TOKEN = 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF3gH5jK7m'; // 40, like an invite token
const ID = 'Xy12Ab34Cd56Ef78Gh90Ij'; // 22, like a list id

describe('scrub', () => {
	it.each([
		[`https://wrappy.gift/s/${TOKEN}`, 'https://wrappy.gift/s/:token'],
		[`/lists/${ID}/items?sort=new`, '/lists/:token/items'],
		[`/signin?next=/lists/${ID}#top`, '/signin'],
		[`GET /santa/join/${TOKEN}`, 'GET /santa/join/:token'],
		['/(app-public)/lists/[id]', '/(app-public)/lists/[id]'],
		['/u/sam', '/u/sam']
	])('%s → %s', (input, out) => {
		expect(scrub(input)).toBe(out);
	});
	it('passes empty values through', () => {
		expect(scrub(undefined)).toBeUndefined();
		expect(scrub('')).toBe('');
	});
});

describe('scrubEvent', () => {
	it('keeps only safe request fields and the user id', () => {
		const event: Event = {
			request: {
				method: 'POST',
				url: `https://wrappy.gift/unsubscribe/${TOKEN}?x=1`,
				query_string: 'x=1',
				cookies: { session: 'abc' },
				data: { email: 'sam@example.test' },
				headers: { cookie: 'session=abc', 'user-agent': 'Firefox' }
			},
			user: { id: 'u1', email: 'sam@example.test', ip_address: '1.2.3.4' },
			transaction: `/s/${TOKEN}`
		};
		expect(scrubEvent(event)).toMatchObject({
			request: { method: 'POST', url: 'https://wrappy.gift/unsubscribe/:token', headers: { 'user-agent': 'Firefox' } },
			user: { id: 'u1' },
			transaction: '/s/:token'
		});
		expect(event.request).not.toHaveProperty('cookies');
		expect(event.request).not.toHaveProperty('query_string');
		expect(event.request).not.toHaveProperty('data');
		expect(event.user).toEqual({ id: 'u1' });
	});

	it('drops a user with no id', () => {
		expect(scrubEvent({ user: { email: 'sam@example.test' } }).user).toBeUndefined();
	});

	it('scrubs breadcrumbs, spans, trace data and exception messages', () => {
		const event = scrubEvent({
			breadcrumbs: [{ category: 'navigation', data: { from: `/lists/${ID}`, to: '/lists', n: 2 } }],
			spans: [
				{
					span_id: '1',
					trace_id: '2',
					start_timestamp: 0,
					description: `GET /api/items/${ID}?q=1`,
					data: { 'url.full': `https://wrappy.gift/s/${TOKEN}` }
				}
			],
			contexts: { trace: { trace_id: '2', span_id: '1', data: { 'http.target': `/s/${TOKEN}` } } },
			exception: { values: [{ type: 'Error', value: `No list ${ID}? Odd` }] }
		} as unknown as Event);
		expect(event.breadcrumbs![0].data).toEqual({ from: '/lists/:token', to: '/lists', n: 2 });
		expect(event.spans![0].description).toBe('GET /api/items/:token');
		expect(event.spans![0].data).toEqual({ 'url.full': 'https://wrappy.gift/s/:token' });
		expect(event.contexts!.trace!.data).toEqual({ 'http.target': '/s/:token' });
		expect(event.exception!.values![0].value).toBe('No list :token? Odd');
	});

	it('scrubs breadcrumb messages', () => {
		expect(scrubBreadcrumb({ message: `fetch /s/${TOKEN}?a=b` }).message).toBe('fetch /s/:token');
	});
});

describe('scrubSpan', () => {
	it('scrubs the name and string attributes, and drops IPs, query strings and headers', () => {
		const span = scrubSpan({
			name: `GET /lists/${ID}`,
			status: 'ok',
			attributes: {
				'url.full': `https://wrappy.gift/lists/${ID}?x=1`,
				'url.path': { value: `/s/${TOKEN}`, type: 'string' },
				'http.response.status_code': 200,
				'url.query': 'next=/x',
				'user.ip_address': { value: '1.2.3.4', type: 'string' },
				'http.request.header.cookie': 'session=abc',
				'http.request.header.authorization': 'Bearer x',
				'db.query.text': { value: 'select `id` from `list` where `id` = ? limit ?', type: 'string' },
				'sveltekit.load.result.message': `No list ${ID}? Odd`
			}
		});
		expect(span).toEqual({
			name: 'GET /lists/:token',
			status: 'ok',
			attributes: {
				'url.full': 'https://wrappy.gift/lists/:token',
				'url.path': { value: '/s/:token', type: 'string' },
				'http.response.status_code': 200,
				'db.query.text': { value: 'select `id` from `list` where `id` = ? limit ?', type: 'string' },
				'sveltekit.load.result.message': 'No list :token? Odd'
			}
		});
	});
});

describe('tracesSampleRate', () => {
	it.each([
		[undefined, 0.1],
		['', 0.1],
		['0', 0],
		['0.25', 0.25],
		['1', 1],
		['2', 0.1],
		['lots', 0.1]
	])('%j → %d', (value, rate) => {
		expect(tracesSampleRate(value)).toBe(rate);
	});
});
