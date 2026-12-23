/** What a running terminal has already shown, so that returning to it does not answer old questions again.
 * Kept apart from the terminal itself, because a console may end while no view is open. */
const shown = new Map<string, string>();

export const shownOutput = (id: string) => shown.get(id) ?? '';
export const rememberOutput = (id: string, output: string) => { shown.set(id, output); };
export const forgetOutput = (id: string) => { shown.delete(id); };
