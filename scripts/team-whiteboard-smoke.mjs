// Run in each renderer. A live node can arrive before the save receipt, or
// before React Flow has measured it. Only retry selection of a clean editor.
export function selectTeamDraft({ id, title, description, x }, root = document) {
  const board = root.querySelector('.team-shared-whiteboard');
  const node = board?.querySelector(`.team-wb-node[data-id="${id}"]`);
  const form = board?.querySelector('.team-wb-inspector form');
  const heading = form?.querySelector('h4')?.textContent ?? '';
  const status = form?.querySelector('.team-wb-save-status')?.textContent ?? '';
  const name = form?.querySelector('input');
  const text = form?.querySelector('textarea');
  const position = form?.querySelector('.team-wb-coordinates input[type="number"]');
  const live = Boolean(board?.querySelector('.team-wb-status')?.textContent.includes('Live verbunden'));
  const visible = Boolean(node && node.checkVisibility({ visibilityProperty: true }));
  const saved = status.includes('Alle Änderungen gespeichert');
  const creating = heading.startsWith('Neue ') || Boolean(board?.querySelector('.team-wb-new-draft'));
  const blocked = Boolean(board?.querySelector('.team-wb-unsaved, .team-wb-unsent, .team-wb-outbox') ||
    !board?.querySelector('.team-wb-toolbar .team-wb-tool-add:not(:disabled)') || (status && !saved));
  const editable = Boolean(name && text && position && !name.disabled && !text.disabled && !position.disabled &&
    !name.readOnly && !text.readOnly && !position.readOnly);
  const matches = heading.includes('Box bearbeiten') && name?.value === title &&
    text?.value === description && position?.value === String(x);
  const selectable = live && visible && !creating && !blocked;
  const ready = selectable && editable && saved && matches;
  if (selectable && !ready) node.click();
  return { ready, live, visible, creating, blocked, editable, saved, matches };
}

export async function waitForDraftEditors(waitFor, pages, { id, title, description, x }) {
  const expression = `(${selectTeamDraft})(${JSON.stringify({ id, title, description, x })})`;
  let states = {};
  let bothReady = false;
  try {
    await waitFor(async () => {
      states = Object.fromEntries(await Promise.all(Object.entries(pages).map(async ([name, page]) =>
        [name, await page.evaluate(expression)])));
      // Re-read both profiles after the last selection. A late snapshot can
      // replace an editor which was ready while its peer was still loading.
      const current = states.owner.ready && states.member.ready;
      const settled = current && bothReady;
      bothReady = current;
      return settled;
    }, 'selected concurrent draft box', 20_000);
  } catch (error) {
    throw new Error(`${error.message}: ${JSON.stringify(states)}`);
  }
}

// Sent to the renderer by value. Keep the edit and the status observation in
// the same CDP call, even if the autosave finishes before the next CDP poll.
export async function editTeamWhiteboardDraft({ action, title, value, timeoutMs = 12_000 }) {
  const form = document.querySelector('.team-wb-inspector form');
  const name = form?.querySelector('input');
  const text = form?.querySelector('textarea');
  const x = form?.querySelector('.team-wb-coordinates input[type="number"]');
  const status = () => form.querySelector('.team-wb-save-status')?.textContent ?? '';
  if (!(form instanceof HTMLFormElement) || !(name instanceof HTMLInputElement) ||
      !(text instanceof HTMLTextAreaElement) || !(x instanceof HTMLInputElement) ||
      name.value !== (action === 'restore-title' ? '' : title))
    throw new Error('Expected the selected draft box.');
  const deadline = performance.now() + timeoutMs;

  async function change(field, next, expected) {
    if (!form.isConnected || field.disabled || field.value === next || status().includes(expected))
      throw new Error('Draft field is not ready for ' + action + '.');
    let observer, timer;
    try {
      await new Promise((resolve, reject) => {
        function check() {
          if (form.isConnected && field.value === next && status().includes(expected)) resolve();
        }
        observer = new MutationObserver(check);
        observer.observe(form, { childList: true, characterData: true, subtree: true });
        timer = setTimeout(() => reject(new Error('Timed out waiting for draft ' + action + ': ' +
          JSON.stringify({ connected: form.isConnected, valueApplied: field.value === next, disabled: field.disabled,
            dirty: status().includes('Speichert automatisch'), saved: status().includes('Alle Änderungen gespeichert') }))),
        Math.max(0, deadline - performance.now()));
        const prototype = field === text ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, next);
        field.dispatchEvent(new Event('input', { bubbles: true }));
        check();
      });
    } finally {
      observer?.disconnect();
      clearTimeout(timer);
    }
  }

  const pending = 'Speichert automatisch';
  if (action === 'position') {
    await change(x, String(value), pending);
    form.requestSubmit();
  } else if (action === 'restore-title') {
    if (text.value !== value) throw new Error('Local draft text was lost before autosave.');
    await change(name, title, pending);
  } else if (action === 'text' || action === 'hold-text') {
    await change(text, value, pending);
    // An unfinished title keeps the real local edit dirty during the other
    // profile's move, even on a runner slower than the debounce interval.
    if (action === 'hold-text') await change(name, '', 'Erst einen Titel eingeben.');
  } else throw new Error('Unknown draft edit.');
}
