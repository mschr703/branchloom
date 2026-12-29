// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { TaskRevisionPanel } from '../../src/renderer/components/TaskRevisionPanel';
import type { Card, Session } from '../../src/shared/types';
import type { ConfirmTaskRevisionInput, TaskRevisionHistory } from '../../src/shared/task-revisions';

const card: Card = { id: 'synthetic-card', projectId: 'synthetic-project', columnId: 'todo',
  title: 'Export CSV and PDF', description: 'Build both formats.', priority: 'none', labels: [],
  wireframeRequired: false, position: 0, createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z', archivedAt: null };
const session: Session = { id: 'run', projectId: card.projectId, cardId: card.id, agentId: 'agent',
  state: 'running', startedAt: card.createdAt, endedAt: null, exitCode: null, output: '' };

describe('task revision entry point', () => {
  it('offers a compact explicit scope-and-reason draft without claiming delivery', () => {
    const html = renderToStaticMarkup(createElement(TaskRevisionPanel, { card, session: null, inputMode: 'unknown',
      mutate: async () => null }));
    expect(html).toContain('<summary>Auftrag ändern');
    expect(html).toContain('Export CSV and PDF');
    expect(html).toContain('Warum ändert sich der Auftrag?');
    expect(html).toContain('Neue Revision bestätigen');
    expect(html).not.toContain('An diesen laufenden Agenten senden');
    expect(html).not.toContain('In neuen Startkontext aufgenommen');
  });

  it('opens the actual revision draft from its visible summary and focuses the title without writing a revision', async () => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const oldStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const history = vi.fn(async () => ({ cardId: card.id, projectId: card.projectId, contentRevision: 1, total: 0, revisions: [] }));
    const confirm = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: { taskRevisionHistory: history, confirmTaskRevision: confirm } });
    const mount = document.createElement('div'); document.body.append(mount);
    const root = createRoot(mount);
    try {
      await act(async () => { root.render(<TaskRevisionPanel card={card} session={session} inputMode="interactive" mutate={async () => null} />); });
      const details = mount.querySelector<HTMLDetailsElement>('.task-revisions')!;
      expect(details.open).toBe(false);
      await act(async () => { details.querySelector('summary')!.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(details.open).toBe(true);
      expect(document.activeElement).toBe(mount.querySelector('input'));
      expect(history).toHaveBeenCalledExactlyOnceWith({ projectId: card.projectId, cardId: card.id });
      expect(confirm).not.toHaveBeenCalled();
    } finally {
      await act(async () => { root.unmount(); });
      mount.remove();
      if (oldStudio) Object.defineProperty(window, 'studio', oldStudio); else Reflect.deleteProperty(window, 'studio');
    }
  });

  const revised = { ...card, description: card.description + '\n\nTrial feedback · Check the second label.',
    updatedAt: '2026-01-01T00:01:00.000Z' };
  const feedback: TaskRevisionHistory = { contentRevision: 2, total: 1, revisions: [{
    projectId: card.projectId, cardId: card.id, id: 'change', number: 1, baseContentRevision: 1, committedContentRevision: 2,
    fromTitle: card.title, fromDescription: card.description, toTitle: revised.title, toDescription: revised.description,
    createdAt: revised.updatedAt, reason: 'Trial feedback', sourceSessionId: null, delivery: 'prepared',
    targetSessionId: null, deliveredAt: null,
  }] };

  async function editor() {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const history = vi.fn(async (): Promise<TaskRevisionHistory> => ({ contentRevision: 1, total: 0, revisions: [] }));
    const confirm = vi.fn(async (_input: ConfirmTaskRevisionInput): Promise<TaskRevisionHistory | null> => null);
    const onDraft = vi.fn();
    vi.stubGlobal('studio', { taskRevisionHistory: history, confirmTaskRevision: confirm });
    const mount = document.body.appendChild(document.createElement('div'));
    const root = createRoot(mount);
    onTestFinished(async () => { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); });
    const show = (value: Card) => act(async () => root.render(<TaskRevisionPanel card={value} session={session}
      inputMode="interactive" onDraft={onDraft} mutate={action => action()} />));
    const toggle = () => act(async () => {
      mount.querySelector('summary')!.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    await show(card);
    const form = mount.querySelector('form')!;
    const title = form.querySelector('input')!;
    const [scope, reason] = form.querySelectorAll('textarea');
    const write = (target: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')!.set!.call(target, value);
      target.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const send = () => act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    const save = form.querySelector<HTMLButtonElement>('[type=submit]')!;
    const reset = () => act(async () => form.querySelector<HTMLButtonElement>('[type=button]')!.click());
    return { onDraft, history, confirm, show, toggle, write, send, save, reset, form, title, scope: scope!, reason: reason! };
  }

  it('uses the saved feedback when the revision opens before the board catches up', async () => {
    const e = await editor();
    e.history.mockResolvedValue(feedback);
    await e.toggle();
    expect(e.scope.value).toBe(revised.description);
    expect(e.scope.readOnly).toBe(true);
    await e.show(revised);
    expect(e.scope.readOnly).toBe(false);
    await e.write(e.title, 'Export files');
    await e.write(e.reason, 'Shorter title');
    await e.show({ ...revised, updatedAt: '2026-01-01T00:02:00.000Z' });
    expect(e.save.disabled).toBe(false);
    await e.send();
    expect(e.confirm).toHaveBeenCalledExactlyOnceWith({ projectId: card.projectId, cardId: card.id,
      title: 'Export files', description: revised.description, reason: 'Shorter title', expectedContentRevision: 2 });
  });

  it('releases the guard when the user undoes an edit or the server confirms the revision', async () => {
    const e = await editor();
    await e.toggle();
    expect(e.onDraft).not.toHaveBeenCalled();
    await e.write(e.scope, 'New text');
    expect(e.onDraft).toHaveBeenLastCalledWith(expect.objectContaining({ cardId: card.id }));
    await e.write(e.scope, card.description);
    expect(e.onDraft).toHaveBeenLastCalledWith(undefined);
    await e.write(e.scope, revised.description);
    await e.write(e.reason, 'Trial feedback');
    expect(e.onDraft).toHaveBeenLastCalledWith(expect.objectContaining({ cardId: card.id }));
    e.confirm.mockResolvedValue(feedback);
    await e.send();
    expect(e.confirm).toHaveBeenCalledTimes(1);
    expect(e.onDraft).toHaveBeenLastCalledWith(undefined);
  });

  it('preserves a draft across incoming feedback and refuses even a direct submit until reset', async () => {
    const e = await editor();
    await e.toggle();
    await e.write(e.title, 'CSV');
    await e.write(e.scope, 'Keep a draft');
    await e.write(e.reason, 'Reduce scope');
    expect(e.save.disabled).toBe(false);
    e.history.mockResolvedValue(feedback);
    await e.show(revised);
    await e.toggle();
    await e.toggle();
    expect([e.title.value, e.scope.value, e.reason.value]).toEqual(['CSV', 'Keep a draft', 'Reduce scope']);
    expect(e.form.querySelector('[role=alert]')?.textContent).toContain('Kopiere deine Eingaben');
    expect(e.save.disabled).toBe(true);
    await e.send();
    expect(e.confirm).not.toHaveBeenCalled();
    const discard = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', discard);
    e.reason.focus();
    e.form.querySelector<HTMLButtonElement>('[type=button]')!.focus();
    await e.reset();
    expect(discard).toHaveBeenCalledExactlyOnceWith('Ungespeicherte Änderungen am Auftrag verwerfen?');
    expect(document.activeElement).toBe(e.reason);
    expect([e.title.value, e.scope.value, e.reason.value]).toEqual(['CSV', 'Keep a draft', 'Reduce scope']);
    await e.reset();
    expect(discard).toHaveBeenCalledTimes(2);
    expect([e.title.value, e.scope.value, e.reason.value]).toEqual([revised.title, revised.description, '']);
    await e.write(e.title, 'New title');
    await e.write(e.reason, 'After reviewing the feedback');
    await e.send();
    expect(e.confirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ expectedContentRevision: 2,
      title: 'New title', description: revised.description }));
  });

  it('does not silently retry a rejected draft against a newer revision with the same text', async () => {
    const e = await editor();
    await e.toggle();
    await e.write(e.title, 'CSV');
    await e.write(e.reason, 'Shorter');
    e.history.mockResolvedValue({ contentRevision: 3, total: 0, revisions: [] });
    await e.send();
    expect(e.confirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ expectedContentRevision: 1 }));
    expect(e.save.disabled).toBe(true);
    expect([e.title.value, e.reason.value]).toEqual(['CSV', 'Shorter']);
    await e.send();
    expect(e.confirm).toHaveBeenCalledOnce();
  });

  it('explains the live boundary without offering a one-shot or unknown run direct delivery', () => {
    const oneShot = renderToStaticMarkup(<TaskRevisionPanel card={card} session={session} inputMode="one-shot" mutate={async () => null} />);
    expect(oneShot).toContain('Bestätigen pausiert weitere Workflow- und Queue-Schritte');
    expect(oneShot).toContain('Dieser laufende One-Shot nimmt keine Eingabe an');
    expect(oneShot).toContain('Laufende Team-Worker lassen sich hier nicht live umsteuern');
    const interactive = renderToStaticMarkup(<TaskRevisionPanel card={card} session={session} inputMode="interactive" mutate={async () => null} />);
    expect(interactive).toContain('interaktive PTY-Sitzung');
    expect(interactive).toContain('Die Eingabe belegt keine inhaltliche Übernahme');
    const unknown = renderToStaticMarkup(<TaskRevisionPanel card={card} session={session} inputMode="unknown" mutate={async () => null} />);
    expect(unknown).toContain('Direkte Eingabe für diesen Lauf ist nicht belegt');
  });

  it('only offers direct delivery for a prepared revision with proven interactive input', async () => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const oldStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const revision: TaskRevisionHistory = { contentRevision: 2, total: 1, revisions: [{
      id: 'revision', projectId: card.projectId, cardId: card.id, number: 1,
      baseContentRevision: 1, committedContentRevision: 2,
      fromTitle: card.title, fromDescription: card.description,
      toTitle: 'CSV only', toDescription: 'Build CSV only.', reason: 'PDF is no longer needed.',
      trial: { projectId: card.projectId, cardId: card.id, id: 'checked-copy', revision: 1, page: 'billing.html', viewport: 'mobile',
        resultHead: 'b'.repeat(40), sourceHead: 'a'.repeat(40), testedAt: card.createdAt, viewedAt: card.createdAt, withPicture: true },
      createdAt: card.createdAt, sourceSessionId: session.id, delivery: 'prepared',
      targetSessionId: null, deliveredAt: null,
    }] };
    const submit = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: { taskRevisionHistory: vi.fn(async () => revision), submitTaskRevision: submit } });
    const mount = document.createElement('div'); document.body.append(mount);
    const root = createRoot(mount);
    try {
      await act(async () => { root.render(<TaskRevisionPanel card={card} session={session} inputMode="interactive" mutate={async () => null} />); });
      await act(async () => { mount.querySelector('summary')!.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(mount.textContent).toContain('An diesen laufenden Agenten senden');
      expect(mount.querySelector('.trial-record')?.textContent).toContain('billing.html');
      expect(mount.querySelector('.trial-record')?.textContent).toContain('checked-copy');
      await act(async () => { root.render(<TaskRevisionPanel card={card} session={session} inputMode="one-shot" mutate={async () => null} />); });
      expect(mount.textContent).not.toContain('An diesen laufenden Agenten senden');
      await act(async () => { root.render(<TaskRevisionPanel card={card} session={session} inputMode="unknown" mutate={async () => null} />); });
      expect(mount.textContent).not.toContain('An diesen laufenden Agenten senden');
      expect(submit).not.toHaveBeenCalled();
    } finally {
      await act(async () => { root.unmount(); });
      mount.remove();
      if (oldStudio) Object.defineProperty(window, 'studio', oldStudio); else Reflect.deleteProperty(window, 'studio');
    }
  });
});
