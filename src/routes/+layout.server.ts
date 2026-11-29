import { toCurrency } from '#lib/format';
import { newActivityCount } from '#lib/server/activity';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, depends }) => {
	// The What's new page invalidates this once it has marked everything seen.
	depends('app:activity');
	const u = locals.user;
	return {
		user: u ? { id: u.id, name: u.name, email: u.email, theme: u.theme ?? 'system', username: u.username ?? null, currency: toCurrency(u.currency) } : null,
		activity: u?.name ? await newActivityCount(u) : 0
	};
};
