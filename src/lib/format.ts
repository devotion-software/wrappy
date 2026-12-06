/** Shared display helpers (client + server). */

export function formatPrice(price: string | null | undefined, currency = 'GBP'): string | null {
	if (price === null || price === undefined || price === '') return null;
	const n = Number(price);
	if (!Number.isFinite(n)) return null;
	try {
		return new Intl.NumberFormat('en-GB', {
			style: 'currency',
			currency,
			minimumFractionDigits: n % 1 === 0 ? 0 : 2,
			maximumFractionDigits: 2
		}).format(n);
	} catch {
		return `${n.toFixed(2)} ${currency}`;
	}
}

/** "2026-12-25" → "25 Dec" (adds the year when it isn't this year). */
export function formatDate(iso: string | null | undefined): string | null {
	if (!iso) return null;
	const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
	if (Number.isNaN(d.getTime())) return null;
	const sameYear = d.getUTCFullYear() === new Date().getUTCFullYear();
	return d.toLocaleDateString('en-GB', {
		day: 'numeric',
		month: 'short',
		...(sameYear ? {} : { year: 'numeric' }),
		timeZone: 'UTC'
	});
}

/** "just now", "5 minutes ago", "3 hours ago", "yesterday", "4 days ago", then a date. */
export function timeAgo(at: Date, now = new Date()): string {
	const mins = Math.floor((now.getTime() - at.getTime()) / 60_000);
	if (mins < 1) return 'just now';
	if (mins < 60) return `${plural(mins, 'minute')} ago`;
	const hours = Math.floor(mins / 60);
	if (hours < 24) return `${plural(hours, 'hour')} ago`;
	const days = Math.floor(hours / 24);
	if (days === 1) return 'yesterday';
	if (days < 7) return `${days} days ago`;
	return formatDate(at.toISOString()) ?? '';
}

export function plural(n: number, one: string, many = `${one}s`): string {
	return `${n} ${n === 1 ? one : many}`;
}

/** Stable small tilt for a hand-drawn checkbox, derived from an id (−3° to +2.5°). */
/** "Ann", "Ann and Bob", "Ann, Bob and Cat" */
export function listNames(names: string[]): string {
	return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

export function tiltFor(id: string): number {
	let h = 0;
	for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
	return ((Math.abs(h) % 12) - 6) / 2;
}

export const CURRENCIES = ['GBP', 'EUR', 'USD', 'CAD', 'AUD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'JPY', 'INR'] as const;
export type Currency = (typeof CURRENCIES)[number];
export const DEFAULT_CURRENCY: Currency = 'GBP';

/** A supported currency code (case-insensitive), or the fallback. */
export function toCurrency(value: unknown, fallback: string | null = DEFAULT_CURRENCY): Currency {
	const c = String(value ?? '').toUpperCase();
	if ((CURRENCIES as readonly string[]).includes(c)) return c as Currency;
	return fallback && (CURRENCIES as readonly string[]).includes(fallback) ? (fallback as Currency) : DEFAULT_CURRENCY;
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "12 March" for a day-and-month birthday stored as '03-12'. */
export function birthdayLabel(mmdd: string): string {
	const [m, d] = mmdd.split('-').map(Number);
	return `${d} ${MONTHS[m - 1]}`;
}

/** "Sam", "Sam & Alex", "Sam, Alex & Jo". */
export function joinNames(names: string[]): string {
	if (names.length <= 1) return names[0] ?? '';
	return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}
