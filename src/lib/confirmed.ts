/**
 * Form field the page adds once someone has answered "yes" to an on-page confirmation. Actions
 * that delete or reveal something refuse to run without it (see server/confirmed.ts), so a tap
 * before the page's scripts have loaded, which would skip the question, can't do any harm.
 */
export const CONFIRMED_FIELD = 'confirmed';
