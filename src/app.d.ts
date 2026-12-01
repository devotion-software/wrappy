import type { Session, User } from '#lib/auth';

// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	// Injected from package.json by vite.config.ts.
	const __APP_VERSION__: string;

	namespace App {
		interface Locals {
			user: User | null;
			session: Session | null;
		}
		interface PageData {
			/** Which main-menu section to light up, when the URL alone would pick the wrong one (e.g. '/santa'). */
			nav?: string;
		}
	}
}

export {};
