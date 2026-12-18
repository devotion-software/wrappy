import type { Session, User } from '#lib/auth';

// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	// Injected from package.json by vite.config.ts.
	const __APP_VERSION__: string;
	// The commit the build came from (SOURCE_COMMIT), or null when it wasn't set. See vite.config.ts.
	const __APP_COMMIT__: string | null;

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
