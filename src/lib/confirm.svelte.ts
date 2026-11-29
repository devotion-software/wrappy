/**
 * In-page confirmations, in place of window.confirm(). iOS Safari can skip a page's
 * dialogs and treat them as "Cancel", which made buttons like "Delete this item
 * everywhere" silently do nothing. <ConfirmDialog /> in the root layout shows these.
 */

import { CONFIRMED_FIELD } from '#lib/confirmed';

export type ConfirmOptions = { yes?: string; no?: string };
type Pending = { message: string; yes: string; no: string; answer: (ok: boolean) => void };

class Confirmation {
	// Raw, so `current === pending` compares the object we stored, not a reactive copy.
	current = $state.raw<Pending | null>(null);
}
export const confirmation = new Confirmation();

/** Ask a yes/no question on the page; resolves true only when the yes button is pressed. */
export function ask(message: string, { yes = 'Yes', no = 'Cancel' }: ConfirmOptions = {}): Promise<boolean> {
	confirmation.current?.answer(false);
	return new Promise((resolve) => {
		const pending: Pending = {
			message,
			yes,
			no,
			answer: (ok) => {
				if (confirmation.current === pending) confirmation.current = null;
				resolve(ok);
			}
		};
		confirmation.current = pending;
	});
}

/** Mark a form as answered "yes", so the server lets the action run (see #lib/confirmed). */
function markConfirmed(form: HTMLFormElement) {
	let input = form.querySelector<HTMLInputElement>(`input[name="${CONFIRMED_FIELD}"]`);
	if (!input) {
		input = document.createElement('input');
		input.type = 'hidden';
		input.name = CONFIRMED_FIELD;
		form.append(input);
	}
	input.value = '1';
}

/**
 * `onsubmit` handler for a plain (not enhanced) form: holds the submit, asks, and resubmits the
 * form if the answer is yes. Its button should stay disabled until `app.ready`, and the action be
 * wrapped in `needsConfirming`, so nothing happens without the answer.
 */
export function confirmSubmit(message: string | (() => string), opts?: ConfirmOptions) {
	return (e: SubmitEvent) => {
		const form = e.currentTarget as HTMLFormElement;
		if (form.dataset.confirmed) {
			delete form.dataset.confirmed;
			return;
		}
		e.preventDefault();
		const submitter = e.submitter as HTMLButtonElement | null;
		ask(typeof message === 'function' ? message() : message, opts).then((ok) => {
			if (!ok) return;
			form.dataset.confirmed = '1';
			markConfirmed(form);
			form.requestSubmit(submitter ?? undefined);
		});
	};
}

type EnhanceInput = { formData: FormData; cancel: () => void; action: URL };

/**
 * For `use:enhance`: ask first, and only send the form (marked as confirmed) on yes. `then` is the
 * usual enhance callback to run afterwards, if any.
 */
export function askFirst<R = void>(message: string | (() => string), opts?: ConfirmOptions, then?: (input: EnhanceInput) => R) {
	return async (input: EnhanceInput) => {
		const { formData, cancel } = input;
		if (!(await ask(typeof message === 'function' ? message() : message, opts))) {
			cancel();
			return;
		}
		formData.set(CONFIRMED_FIELD, '1');
		return then?.(input);
	};
}
