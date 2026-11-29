import { and, eq, inArray, isNull } from 'drizzle-orm';
import { db } from './db';
import { list, listOccasion, profileAbout } from './db/schema';
import { newId } from './ids';
import { listOccasions, MAX_OCCASIONS, syncEventDate } from './occasions';
export { birthdayLabel } from '#lib/format';

/** "About me": what helps people choose presents for someone. See db profile_about. */
export interface About {
	sizes: string | null;
	colours: string | null;
	likes: string | null;
	avoid: string | null;
	/** 'MM-DD', no year. */
	birthday: string | null;
}

export const ABOUT_LIMITS = { sizes: 300, colours: 200, likes: 600, avoid: 600 } as const;

const EMPTY: About = { sizes: null, colours: null, likes: null, avoid: null, birthday: null };

export const isEmpty = (a: About | null) => !a || Object.values(a).every((v) => !v);

/** Someone's About me, or null if they haven't filled any of it in. */
export async function getAbout(userId: string): Promise<About | null> {
	const [row] = await db.select().from(profileAbout).where(eq(profileAbout.userId, userId)).limit(1);
	if (!row) return null;
	const a: About = { sizes: row.sizes, colours: row.colours, likes: row.likes, avoid: row.avoid, birthday: row.birthday };
	return isEmpty(a) ? null : a;
}

/** The next time this birthday comes round, today included, as 'YYYY-MM-DD'. 29 Feb falls on the 28th in other years. */
export function nextBirthday(mmdd: string, today: string): string {
	const [m, d] = mmdd.split('-').map(Number);
	const year = Number(today.slice(0, 4));
	const on = (y: number) => {
		const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
		const day = m === 2 && d === 29 && !leap ? 28 : d;
		return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
	};
	return on(year) >= today ? on(year) : on(year + 1);
}

/** Read the account page's About me form. Empty fields are fine; so is leaving the birthday out. */
export function parseAboutForm(fd: FormData): { about: About } | { error: string } {
	const text = (k: keyof typeof ABOUT_LIMITS) => {
		const v = String(fd.get(k) ?? '').trim();
		return v || null;
	};
	const about: About = { ...EMPTY, sizes: text('sizes'), colours: text('colours'), likes: text('likes'), avoid: text('avoid') };
	for (const [k, max] of Object.entries(ABOUT_LIMITS) as [keyof typeof ABOUT_LIMITS, number][]) {
		if ((about[k]?.length ?? 0) > max) return { error: `Keep that under ${max} characters.` };
	}
	const month = Number(fd.get('birthdayMonth') || 0);
	const day = Number(fd.get('birthdayDay') || 0);
	if (month || day) {
		if (!month || !day) return { error: 'Pick both the day and the month of your birthday, or neither.' };
		// Checked against a leap year, so 29 February is allowed.
		const valid = Number.isInteger(month) && Number.isInteger(day) && month <= 12 && day <= new Date(Date.UTC(2000, month, 0)).getUTCDate();
		if (!valid) return { error: 'That isn’t a real date.' };
		about.birthday = `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
	}
	return { about };
}

export async function saveAbout(userId: string, about: About) {
	if (isEmpty(about)) {
		await db.delete(profileAbout).where(eq(profileAbout.userId, userId));
		return;
	}
	await db.insert(profileAbout).values({ userId, ...about }).onDuplicateKeyUpdate({ set: { ...about } });
}

/** Their own lists a birthday could go on: not Secret Santa or archived ones, and saying which already have it. */
export async function birthdayLists(userId: string) {
	const lists = await db
		.select({ id: list.id, title: list.title })
		.from(list)
		.where(and(eq(list.ownerId, userId), isNull(list.santaId), isNull(list.archivedAt)));
	const occasions = lists.length
		? await db
				.select({ listId: listOccasion.listId, name: listOccasion.name })
				.from(listOccasion)
				.where(inArray(listOccasion.listId, lists.map((l) => l.id)))
		: [];
	const withIt = new Set(occasions.filter((o) => o.name.toLowerCase() === 'birthday').map((o) => o.listId));
	return lists.map((l) => ({ ...l, hasBirthday: withIt.has(l.id) }));
}

/**
 * Add "Birthday" as an occasion on one of their lists, on its next date, so guests can say a
 * present is for it and the list's reminders go out before it.
 */
export async function addBirthdayToList(userId: string, listId: string, today: string): Promise<{ error: string } | { added: string }> {
	const about = await getAbout(userId);
	if (!about?.birthday) return { error: 'Add your birthday first.' };
	const [l] = await db
		.select()
		.from(list)
		.where(and(eq(list.id, listId), eq(list.ownerId, userId), isNull(list.santaId)))
		.limit(1);
	if (!l) return { error: 'Pick one of your lists.' };
	const existing = await listOccasions(l.id);
	if (existing.some((o) => o.name.toLowerCase() === 'birthday')) return { error: `${l.title} already has your birthday.` };
	if (existing.length >= MAX_OCCASIONS) return { error: `A list can have up to ${MAX_OCCASIONS} occasions.` };
	await db.insert(listOccasion).values({ id: newId(), listId: l.id, name: 'Birthday', occasionDate: nextBirthday(about.birthday, today) });
	await syncEventDate(l.id);
	return { added: l.title };
}
