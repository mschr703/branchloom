// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import type { TeamProjectMember } from '../../src/main/team-remote-client';
import { AskForAgents, TeamAgentRequests } from '../../src/renderer/components/AgentRequest';
import { INBOX_CHANGED_EVENT } from '../../src/renderer/decision-navigation';

const workspaceId = '11111111-1111-4111-8111-111111111111', projectId = '22222222-2222-4222-8222-222222222222', scope = { workspaceId, projectId };
const askedAt = '2026-12-25T18:00:00.000Z', declinedAt = '2026-12-25T18:05:00.000Z';
let drop: (() => void) | undefined;
afterEach(() => { drop?.(); drop = undefined; vi.unstubAllGlobals(); });

async function show(element: React.ReactElement, studio: Record<string, unknown>) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); (window as unknown as { studio: unknown }).studio = studio;
  const place = document.body.appendChild(document.createElement('div')), root = createRoot(place);
  drop = () => { act(() => root.unmount()); place.remove(); };
  const draw = (next: React.ReactElement) => act(async () => { root.render(next); });
  await draw(element);
  const press = (name: string) => act(async () => { [...place.querySelectorAll('button')].find(button => button.textContent === name)!.click(); });
  return { place, draw, press, buttons: () => [...place.querySelectorAll('button')].map(button => button.textContent) };
}
const ask = (rest: Partial<Parameters<typeof AskForAgents>[0]> = {}) => <AskForAgents scope={scope} memberId="nino" ownerName="Mara" onChat={() => undefined} {...rest} />;

it('asks with one click and says who decides', async () => {
  const changeAgentRequest = vi.fn().mockResolvedValue({ request: { askedAt } }), onChanged = vi.fn(), onChat = vi.fn();
  const { place, press, buttons } = await show(ask({ onChanged, onChat }), { changeAgentRequest });
  expect(place.textContent).toBe('Um hier eigene Agenten zu starten, brauchst du eine Freigabe.Freigabe anfragen');
  await press('Freigabe anfragen');
  expect(changeAgentRequest).toHaveBeenCalledWith({ ...scope, action: 'ask', memberId: 'nino' });
  expect(place.querySelector('[role="status"]')?.textContent).toBe('Freigabe angefragt. Mara entscheidet.');
  expect(buttons()).toEqual(['Anfrage zurückziehen']); expect(onChanged).toHaveBeenCalledOnce(); expect(onChat).not.toHaveBeenCalled();
});

it('keeps the answer until the member list knows it, and follows the list from then on', async () => {
  const { place, draw, press } = await show(ask(), { changeAgentRequest: vi.fn().mockResolvedValue({ request: { askedAt } }) });
  await press('Freigabe anfragen');
  // A read that started before the click still says that nobody asked.
  await draw(ask({ request: undefined }));
  expect(place.textContent).toContain('Freigabe angefragt.');
  await draw(ask({ request: { askedAt } }));
  expect(place.textContent).toContain('Freigabe angefragt.');
  await draw(ask({ request: { askedAt, declinedAt } }));
  expect(place.textContent).toBe('Mara gibt eigene Agenten gerade nicht frei.Noch einmal anfragen');
});

it('takes the request back', async () => {
  const changeAgentRequest = vi.fn().mockResolvedValue({ request: null });
  const { press, buttons } = await show(ask({ request: { askedAt } }), { changeAgentRequest });
  await press('Anfrage zurückziehen');
  expect(changeAgentRequest).toHaveBeenCalledWith({ ...scope, action: 'withdraw', memberId: 'nino' });
  expect(buttons()).toEqual(['Freigabe anfragen']);
});

it('prepares the chat message where the team server does not know requests yet, and shows every other failure', async () => {
  const changeAgentRequest = vi.fn().mockRejectedValueOnce(new Error("Error invoking remote method 'studio:changeAgentRequest': Error: Bitte den Teamserver aktualisieren.")).mockRejectedValueOnce(new Error('Der Stand hat sich geändert. Bitte neu laden und erneut prüfen.'));
  const onChat = vi.fn(), { place, press } = await show(ask({ onChat }), { changeAgentRequest });
  await press('Freigabe anfragen');
  expect(onChat).toHaveBeenCalledOnce(); expect(place.querySelector('[role="alert"]')).toBeNull();
  await press('Freigabe anfragen');
  expect(onChat).toHaveBeenCalledOnce(); expect(place.querySelector('[role="alert"]')?.textContent).toBe('Der Stand hat sich geändert. Bitte neu laden und erneut prüfen.');
});

const member = (id: string, rest: Partial<TeamProjectMember> = {}) => ({ id, displayName: id, role: 'developer', roleRevision: 4, projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: false, providers: [], ...rest }) as TeamProjectMember;

it('names the chat where nothing can prepare the message', async () => {
  const { place, press } = await show(ask({ onChat: undefined }), { changeAgentRequest: vi.fn().mockRejectedValue(new Error('Bitte den Teamserver aktualisieren.')) });
  await press('Freigabe anfragen');
  expect(place.querySelector('[role="alert"]')?.textContent).toBe('Frag Mara im Teamchat danach.');
});

it('lets the owner allow it right there', async () => {
  const setTeamAgentStart = vi.fn().mockResolvedValue({ memberId: 'Nino', canStartAgent: true }), changeAgentRequest = vi.fn().mockResolvedValue({ request: { askedAt: declinedAt, declinedAt } }), onChanged = vi.fn();
  const members = [member('Lea', { agentRequest: { askedAt: declinedAt } }), member('Nino', { agentRequest: { askedAt } }), member('Kim'), member('Jo', { agentRequest: { askedAt, declinedAt } })];
  const { place, draw, press } = await show(<TeamAgentRequests {...scope} members={members} onChanged={onChanged} />, { setTeamAgentStart, changeAgentRequest });
  // The one who waits longest comes first. What was answered is gone.
  expect([...place.querySelectorAll('li strong')].map(row => row.textContent)).toEqual(['Nino möchte eigene Agenten starten', 'Lea möchte eigene Agenten starten']);
  const told = vi.fn(); window.addEventListener(INBOX_CHANGED_EVENT, told); onTestFinished(() => window.removeEventListener(INBOX_CHANGED_EVENT, told));
  await press('Freigeben');
  expect(told).toHaveBeenCalledOnce();
  expect(setTeamAgentStart).toHaveBeenCalledWith({ ...scope, memberId: 'Nino', grant: true, expectedRoleRevision: 4, expectedCanStartAgent: false });
  expect(onChanged).toHaveBeenCalledOnce();
  expect(place.querySelector('[role="status"]')?.textContent).toBe('Nino kann jetzt eigene Agenten starten.');
  expect(place.querySelectorAll('li')).toHaveLength(1);
  // The next decision has its own words, and the ones about Nino go.
  await press('Nicht jetzt');
  expect(changeAgentRequest).toHaveBeenCalledOnce(); expect(place.querySelector('[role="status"]')).toBeNull();
  // Whoever asks again later is there again.
  await draw(<TeamAgentRequests {...scope} members={[member('Nino', { agentRequest: { askedAt: '2026-12-26T09:00:00.000Z' } })]} onChanged={onChanged} />);
  expect(place.querySelectorAll('li')).toHaveLength(1);
});

it('says not now to the request on the screen, and keeps it when that fails', async () => {
  const changeAgentRequest = vi.fn().mockRejectedValueOnce(new Error('Der Stand hat sich geändert. Bitte neu laden und erneut prüfen.')).mockResolvedValue({ request: { askedAt, declinedAt } });
  const { place, press } = await show(<TeamAgentRequests {...scope} members={[member('Nino', { agentRequest: { askedAt } })]} onChanged={() => undefined} />, { changeAgentRequest });
  await press('Nicht jetzt');
  expect(place.querySelector('[role="alert"]')?.textContent).toContain('Der Stand hat sich geändert.'); expect(place.querySelectorAll('li')).toHaveLength(1);
  await press('Nicht jetzt');
  expect(changeAgentRequest).toHaveBeenLastCalledWith({ ...scope, action: 'decline', memberId: 'Nino', askedAt });
  expect(place.textContent).toBe('');
});

it('shows nothing where nobody asks', async () => {
  const { place } = await show(<TeamAgentRequests {...scope} members={[member('Kim')]} onChanged={() => undefined} />, {});
  expect(place.textContent).toBe('');
});
