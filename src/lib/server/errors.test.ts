import { beforeEach, describe, expect, it, vi } from 'vitest';

const scope = vi.hoisted(() => ({ setTag: vi.fn(), setUser: vi.fn(), setExtras: vi.fn() }));
const captureException = vi.hoisted(() => vi.fn());
vi.mock('@sentry/sveltekit', () => ({
	withScope: (fn: (s: typeof scope) => void) => fn(scope),
	captureException
}));

import { reportError } from './errors';

beforeEach(() => {
	vi.clearAllMocks();
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('reportError', () => {
	it('logs and sends the error with its source, user id and extras', async () => {
		const err = new Error('boom');
		await reportError(err, { source: 'reminders', userId: 'u1', extra: { kind: 'list', step: 'send email' } });
		expect(console.error).toHaveBeenCalledWith('[reminders]', err);
		expect(scope.setTag).toHaveBeenCalledWith('source', 'reminders');
		expect(scope.setUser).toHaveBeenCalledWith({ id: 'u1' });
		expect(scope.setExtras).toHaveBeenCalledWith({ kind: 'list', step: 'send email' });
		expect(captureException).toHaveBeenCalledWith(err);
	});

	it('leaves out the user and extras when there are none', async () => {
		await reportError(new Error('x'), { source: 'prices' });
		expect(scope.setUser).not.toHaveBeenCalled();
		expect(scope.setExtras).not.toHaveBeenCalled();
	});

	it('never throws, even if Sentry does', async () => {
		captureException.mockImplementationOnce(() => {
			throw new Error('sdk broke');
		});
		await expect(reportError(new Error('x'), { source: 'push' })).resolves.toBeUndefined();
	});
});
