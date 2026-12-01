import { toCurrency } from '#lib/format';
import { normalisePrice } from './linkMeta';

export function parseSantaForm(fd: FormData):
	| { error: string }
	| {
			input: {
				name: string;
				description: string | null;
				priceLimit: string | null;
				currency: string;
				exchangeDate: string | null;
				requireAddress: boolean;
			};
	  } {
	const name = String(fd.get('name') ?? '').trim();
	if (!name) return { error: 'Give your Secret Santa a name.' };
	if (name.length > 120) return { error: 'Keep the name under 120 characters.' };
	const description = String(fd.get('description') ?? '').trim() || null;
	if (description && description.length > 2000) return { error: 'Keep the guidelines under 2,000 characters.' };
	const rawLimit = String(fd.get('priceLimit') ?? '').trim();
	const priceLimit = rawLimit ? normalisePrice(rawLimit) : null;
	if (rawLimit && !priceLimit) return { error: 'Enter the budget as a number, like 20.' };
	const currency = toCurrency(fd.get('currency'));
	const exchangeDate = String(fd.get('exchangeDate') ?? '').trim() || null;
	if (exchangeDate && !/^\d{4}-\d{2}-\d{2}$/.test(exchangeDate)) return { error: 'Pick a valid date.' };
	const requireAddress = fd.get('requireAddress') === 'on';
	return { input: { name, description, priceLimit, currency, exchangeDate, requireAddress } };
}

export const ADDRESS_MAX = 500;

/** A postal address as typed: trimmed lines, no runs of blank lines. Null when empty. */
export function parseAddress(raw: unknown): { address: string | null } | { error: string } {
	const address = String(raw ?? '')
		.replace(/\r\n?/g, '\n')
		.split('\n')
		.map((l) => l.trim())
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
	if (address.length > ADDRESS_MAX) return { error: 'Keep the address under 500 characters.' };
	return { address: address || null };
}
