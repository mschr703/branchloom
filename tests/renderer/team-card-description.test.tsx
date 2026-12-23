// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DescriptionReview } from '../../src/shared/team-card-description';
import type { SharedDraftState } from '../../src/renderer/components/TeamCardDraftEditor';

let write: (state: SharedDraftState) => void;
let editor: { collapsed?: boolean; start?: { token: number; text: string } };
vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({
  TeamCardDraftEditor: (props: { onState: typeof write; collapsed?: boolean; start?: { token: number; text: string } }) => {
    write = props.onState; editor = props;
    return <p className="editor" hidden={props.collapsed}>Draft</p>;
  },
}));
import { TeamCardDescription } from '../../src/renderer/components/TeamCardDescription';

const scope = { workspaceId: 'ws', projectId: 'p', expectedMemberId: 'm', cardId: 'c' };
const compared: DescriptionReview = { ...scope, revision: 3, draftRevision: 7, current: 'One line', proposed: 'One new line', authors: ['Mia'],
  locked: false, mayAccept: true, versions: [] };
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const brief = vi.fn(), review = vi.fn(), accept = vi.fn(), accepted = vi.fn(), pending = vi.fn();

async function render(props: { canEdit?: boolean; reviewable?: boolean; readable?: boolean; mayStart?: boolean; revision?: number } = {}) {
  await act(async () => root.render(<TeamCardDescription scope={scope} revision={3} language="de" readable reviewable canEdit mayStart cardTitle="Price"
    onAccepted={accepted} onPending={pending} {...props} />));
}
const draft = (text: string, saved = true) => act(async () => write({ text, ready: true, saved }));
const button = (label: string, root: ParentNode = document) => [...root.querySelectorAll('button')].find(item => item.textContent === label);
const click = (label: string) => act(async () => button(label)!.click());
const dialog = () => document.querySelector('dialog');

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  for (const mock of [brief, review, accept, accepted, pending]) mock.mockReset();
  brief.mockImplementation(async input => ({ ...scope, memberId: 'm', cardId: 'c', revision: input.expectedRevision, description: 'One line' }));
  review.mockResolvedValue(compared);
  accept.mockImplementation(async input => ({ cardId: 'c', mutationId: input.mutationId, revision: 4, repeated: false }));
  Object.assign(window, { studio: { teamCardBrief: brief, teamCardDescription: review, acceptTeamCardDescription: accept } });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it('shows the approved text first and opens the draft with it on request', async () => {
  await render();
  expect(host.textContent).toContain('Bestätigt');
  expect(host.textContent).toContain('One line');
  expect(editor.collapsed).toBe(true);
  expect(button('Bearbeiten')!.disabled).toBe(true);
  await draft('');
  await click('Bearbeiten');
  await click('In den Entwurf kopieren');
  expect(editor).toMatchObject({ collapsed: false, start: { token: 1, text: 'One line' } });
  expect(button('Änderungen prüfen')).toBeUndefined();
  await draft('One new line', false);
  expect(button('Änderungen prüfen')!.disabled).toBe(true);
  expect(pending).toHaveBeenLastCalledWith(true);
  await draft('One new line');
  expect(host.textContent).toContain('Entwurf mit offenen Änderungen');
  expect(host.textContent).not.toContain('One line');
  await click('Bestätigten Stand ansehen');
  expect(host.querySelector('.team-card-approved')!.textContent).toBe('One line');
});

it('asks the team server again when the role changes while the card is open', async () => {
  const refuse = async () => { throw new Error('This action is not permitted for the member.'); };
  brief.mockImplementation(refuse);
  await render({ mayStart: false });
  expect(host.textContent).toContain('sehen nur Mitglieder, die Agenten starten dürfen');
  brief.mockImplementation(async input => ({ ...scope, memberId: 'm', revision: input.expectedRevision, description: 'One line' }));
  await render({ mayStart: true });
  expect(host.textContent).toContain('One line');
  expect(host.textContent).not.toContain('sehen nur Mitglieder');
  brief.mockImplementation(refuse);
  await render({ mayStart: false });
  expect(host.textContent).not.toContain('One line');
  expect(host.textContent).toContain('sehen nur Mitglieder, die Agenten starten dürfen');
  await render({ mayStart: false });
  expect(brief).toHaveBeenCalledTimes(3);
});

it('says who can read the draft before it copies the approved text there', async () => {
  await render(); await draft('');
  expect(host.textContent).not.toContain('auch ohne das Recht');
  await click('Bearbeiten');
  expect(host.textContent).toContain('Danach können ihn alle im Projekt lesen, auch ohne das Recht auf die bestätigte Beschreibung.');
  expect(editor).toMatchObject({ collapsed: true, start: undefined });
  expect(document.activeElement).toBe(button('In den Entwurf kopieren'));
  await click('Abbrechen');
  await act(async () => { await new Promise(done => requestAnimationFrame(done)); });
  expect(editor).toMatchObject({ collapsed: true, start: undefined });
  expect(document.activeElement).toBe(button('Bearbeiten'));
  // A colleague wrote in the meantime. Nothing is left to copy, so the draft simply opens.
  await click('Bearbeiten'); await draft('One line');
  expect(button('In den Entwurf kopieren')).toBeUndefined();
  await click('Bearbeiten');
  expect(editor.collapsed).toBe(false);
});

it('approves exactly the compared pair and repeats an unanswered approval as the same command', async () => {
  await render(); await draft('One new line'); await click('Änderungen prüfen');
  expect(review).toHaveBeenCalledExactlyOnceWith(scope);
  expect(dialog()!.textContent).toContain('Entwurf von Mia');
  expect([...dialog()!.querySelectorAll('[data-kind]')].map(row => row.textContent)).toEqual(['Entfernt: One line', 'Neu: One new line']);
  expect(dialog()!.querySelector('ins mark')!.textContent).toContain('new');
  expect(accept).not.toHaveBeenCalled();
  accept.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await click('Als Beschreibung übernehmen');
  expect(dialog()!.textContent).toContain('Teamserver hat nicht geantwortet');
  await click('Übernahme prüfen');
  expect(accept).toHaveBeenCalledTimes(2);
  expect(accept.mock.calls[1]).toEqual(accept.mock.calls[0]);
  expect(accept.mock.calls[0]![0]).toEqual({ ...scope, expectedRevision: 3, expectedDraftRevision: 7, mutationId: expect.any(String), confirmed: true });
  expect(accepted).toHaveBeenCalledOnce();
  expect(dialog()).toBeNull();
  expect(document.activeElement?.textContent).toBe('Beschreibung');
});

it('asks for a new comparison after an intermediate change', async () => {
  await render(); await draft('One new line'); await click('Änderungen prüfen');
  accept.mockRejectedValueOnce(new Error('Team data changed. Reload before retrying.'));
  await click('Als Beschreibung übernehmen');
  expect(button('Als Beschreibung übernehmen')).toBeUndefined();
  review.mockResolvedValue({ ...compared, draftRevision: 8, proposed: 'Another line' });
  await click('Neu vergleichen');
  await click('Als Beschreibung übernehmen');
  expect(accept.mock.calls[1]![0]).toMatchObject({ expectedDraftRevision: 8 });
  expect(accept.mock.calls[1]![0].mutationId).not.toBe(accept.mock.calls[0]![0].mutationId);
});

it.each([[{ mayAccept: false }, 'Owner oder Projekt-Admin'], [{ locked: true }, 'Ein Agent arbeitet'], [{ proposed: null }, 'geschützte Angaben'],
  [{ current: null }, 'geschützte Angaben'], [{ proposed: 'One line' }, 'entspricht'], [{ proposed: 'x'.repeat(30_001) }, 'zu lang']])(
  'offers no approval for %o', async (change, text) => {
    review.mockResolvedValue({ ...compared, ...change });
    await render(); await draft('One new line'); await click('Änderungen prüfen');
    expect(dialog()!.textContent).toContain(text);
    expect(button('Als Beschreibung übernehmen')).toBeUndefined();
    await click('Schließen');
    expect(dialog()).toBeNull();
  });

it('explains a missing right to read, keeps the draft open and never offers a blind comparison', async () => {
  brief.mockRejectedValue(new Error('Team action is not permitted for this project.'));
  await render(); await draft('One new line');
  expect(host.textContent).toContain('sehen nur Mitglieder, die Agenten starten dürfen');
  expect(host.querySelector('.editor')!.hasAttribute('hidden')).toBe(false);
  expect(button('Änderungen prüfen')).toBeUndefined();
});

it('keeps an open draft in place while a newer card revision loads and hides the comparison from old team servers', async () => {
  await render({ reviewable: false }); await draft('One new line');
  expect(button('Änderungen prüfen')).toBeUndefined();
  let answer!: (value: unknown) => void;
  brief.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  await render({ revision: 4 });
  expect(editor.collapsed).toBe(false);
  await act(async () => answer({ ...scope, memberId: 'm', revision: 4, description: 'One new line' }));
  expect(editor.collapsed).toBe(true);
  expect(host.textContent).toContain('One new line');
});
