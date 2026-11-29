import { error, fail, redirect } from '@sveltejs/kit';
import { db } from '#lib/server/db';
import { list } from '#lib/server/db/schema';
import { newId } from '#lib/server/ids';
import { parseListForm } from '#lib/server/listForm';
import { copyPlan, createListFrom } from '#lib/server/listCopy';
import { isoDay } from '#lib/server/reminders';
import type { Actions, PageServerLoad } from './$types';

/** `?from=<list id>`: start from one of your old lists (see server/listCopy). */
export const load: PageServerLoad = async ({ locals, url }) => {
	const from = url.searchParams.get('from');
	if (!from) return { copy: null };
	const copy = await copyPlan(locals.user!.id, from, isoDay(new Date()));
	if (!copy) error(404, 'List not found');
	return { copy };
};

export const actions: Actions = {
	default: async ({ request, locals, url }) => {
		const fd = await request.formData();
		const parsed = parseListForm(fd);
		const from = url.searchParams.get('from');
		// Starting from an old list: keep the ticks they'd made.
		if ('error' in parsed) return fail(400, from ? { ...parsed, picked: fd.getAll('itemId').map(String) } : parsed);
		const me = locals.user!.id;
		if (from) {
			const id = await createListFrom(me, from, parsed.input, fd.getAll('itemId').map(String), isoDay(new Date()));
			if (!id) error(404, 'List not found');
			redirect(303, `/lists/${id}`);
		}
		const id = newId();
		await db.insert(list).values({ id, ownerId: me, ...parsed.input });
		redirect(303, `/lists/${id}`);
	}
};
