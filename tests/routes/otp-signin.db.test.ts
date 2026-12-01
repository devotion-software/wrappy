import { describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { user } from '#lib/server/db/schema';
import { newId } from '#lib/server/ids';
import { uniq } from '../helpers/fixtures';

// Capture the code instead of emailing it.
const sent = vi.hoisted(() => new Map<string, string>());
vi.mock('#lib/server/email', async (orig) => ({
	...(await orig<typeof import('#lib/server/email')>()),
	sendOtpEmail: async ({ email, otp }: { email: string; otp: string }) => void sent.set(email, otp)
}));

const { auth } = await import('#lib/auth');

describe('email code sign-in', () => {
	// Accounts a Secret Santa organiser adds are made unverified. Their first sign-in makes better-auth
	// take a lock row with a 43-char id; verification.id used to be varchar(36), so it failed after
	// the code was used up and the person was told their code was wrong.
	it('signs in an account someone else made (unverified) and marks it verified', async () => {
		const email = `added-${uniq()}@example.com`;
		const id = newId();
		await db.insert(user).values({ id, name: 'Added Person', email, emailVerified: false });

		await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
		const otp = sent.get(email);
		expect(otp).toMatch(/^\d{6}$/);

		const res = await auth.api.signInEmailOTP({ body: { email, otp: otp! } });
		expect(res.user.id).toBe(id);

		const [row] = await db.select({ emailVerified: user.emailVerified }).from(user).where(eq(user.id, id));
		expect(row.emailVerified).toBe(true);
	});
});
