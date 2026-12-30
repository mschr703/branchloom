// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, type ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamMemberCollisionAssessment } from '../../src/main/team-member-collisions';
import { TEAM_RUN_SYSTEM_MESSAGE_BODY, type TeamMemberRun, type TeamMemberRunEvent } from '../../src/main/team-workspace';
import { CardMemberRunSection } from '../../src/renderer/components/CardMemberRunSection';
import { HostedDraftPreview } from '../../src/renderer/components/HostedDraftPreview';
import { LocalTeamUsage } from '../../src/renderer/components/LocalTeamUsage';
import { SharedAgentView } from '../../src/renderer/components/SharedAgentView';
import { TeamCardRunUpdates } from '../../src/renderer/components/TeamCardRunUpdates';
import { TeamDesignProofs } from '../../src/renderer/components/TeamDesignProofs';
import { TeamManagerCoordination } from '../../src/renderer/components/TeamManagerCoordination';
import { TeamMemberActivityDock } from '../../src/renderer/components/TeamMemberActivityDock';
import { TeamMemberRunSummary } from '../../src/renderer/components/TeamMemberRunSummary';
import { teamRunText, type TeamRunPhrase } from '../../src/renderer/components/team-run-phrases-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { memberRunReport } from '../../src/renderer/member-run-report';
import type { TeamManagerCoordinationOverview, TeamManagerGroupStatus, TeamManagerProposal } from '../../src/shared/team-manager-coordination';
import { PROOF_DENIED, PROOF_UNAVAILABLE } from '../../src/shared/team-design-proofs';
import { clearShown, failuresInEnglish, leftInGerman, openAll, press, show } from './shown-language';

vi.mock('../../src/renderer/components/ReviewSkills', () => ({ ReviewSkills: () => null }));

const languages = ['en', 'fr', 'zh-CN', 'ru'] as const;
type Language = typeof languages[number];
const id = (n: number) => n.toString().padStart(8, '0') + '-0000-4000-8000-000000000001';
const scope = { workspaceId: id(1), projectId: id(2) }, me = id(3), cardId = id(6), partner = id(7), runId = id(8), stamp = '2026-03-10T09:00:00.000Z';
const own = { ...scope, expectedMemberId: me };
const members = ['Größen zuordnen', 'Beete für März', 'Jörg', 'Übersicht der Beete'];
const rest = (host: HTMLElement, language: Language) => [...leftInGerman(host, language, teamRunText, members), ...(language === 'en' ? [] : failuresInEnglish(host))];
const say = (language: LanguagePreference, wording: TeamRunPhrase, ...values: (string | number)[]) => teamRunText.text(language, wording, ...values);

async function pressText(host: HTMLElement, label: string) {
  const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
  if (!button) throw new Error(`Nothing to press: ${label}`);
  await act(async () => button.click());
  await openAll(host);
}
async function type(field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

const dialog = Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype);
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(async () => {
  await clearShown(); vi.restoreAllMocks();
  for (const name of ['showModal', 'close'] as const) if (dialog[name]) Object.defineProperty(HTMLDialogElement.prototype, name, dialog[name]); else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
});

const event = (sequence: number, kind: TeamMemberRunEvent['kind'], more: object = {}): TeamMemberRunEvent => ({ sequence, projectId: scope.projectId, cardId, cardTitle: members[0]!, runId,
  actorId: me, actorName: 'Jörg', kind, occurredAt: stamp, ...more }) as TeamMemberRunEvent;
const kinds = ['reserved', 'dispatching', 'running', 'succeeded', 'failed', 'cancelled', 'expired', 'stop_requested', 'owner_resolved'] as const;

it.each(languages)('tells the history of the runs of a card in %s', async language => {
  const spoken = Object.entries(TEAM_RUN_SYSTEM_MESSAGE_BODY).map(([kind, body], index) => ({ sourceSequence: 50 + index, projectId: scope.projectId, cardId, cardTitle: members[0], runId, actorId: me, actorName: 'Jörg', kind, body, createdAt: stamp }));
  const page = (more: object = {}) => ({ teamManagerSettings: async () => ({ initiative: 'attentive' }), teamRunSupplement: async () => null,
    teamCardRunEvents: async () => ({ events: kinds.map((kind, index) => event(index + 1, kind)), hasMore: true, observedAt: stamp, checkpointsTruncated: true,
      systemMessages: spoken, checkpoints: [{ sourceId: 4, runId, cardId, cardTitle: members[0], actorId: me, actorName: 'Jörg', reportedAt: stamp }], ...more }) });
  const more = async (host: HTMLElement) => { for (let round = 0; round < 3; round++) await pressText(host, say(language, 'Ältere Meldungen anzeigen')); };
  const card = await show(language, page(), <TeamCardRunUpdates {...own} cardId={cardId} active />);
  await more(card);
  expect(rest(card, language)).toEqual([]);
  expect(card.textContent).toContain(say(language, 'Weitere ältere Kartenereignisse sind abrufbar.'));
  await clearShown();
  const run = await show(language, page({ systemMessages: [] }), <TeamCardRunUpdates {...own} cardId={cardId} active focusRun={{ runId, token: 1 }} />);
  await more(run);
  expect(rest(run, language)).toEqual([]);
  expect(run.textContent).toContain(say(language, 'Mitgliedsgerät hat den Lauf als gestartet bestätigt.'));
  expect(run.textContent).toContain(say(language, 'Weitere ältere Laufereignisse sind abrufbar.'));
  await clearShown();
  const lost = await show(language, { ...page(), teamCardRunEvents: async () => { throw new Error('offline'); } }, <TeamCardRunUpdates {...own} cardId={cardId} active />);
  expect(rest(lost, language)).toEqual([]);
  expect(lost.querySelector('[role=status]')?.textContent).toBe(say(language, 'Laufmeldungen derzeit nicht erreichbar.'));
});

const run = { id: runId, ...scope, cardId, actorId: me, deviceId: id(4), mutationId: id(5), cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: members[0], state: 'succeeded', createdAt: stamp, updatedAt: stamp, expiresAt: stamp,
  exitCode: 0, changedPaths: ['src/beds.ts'] } as Omit<TeamMemberRun, 'cardBrief'>;
const collision = { runId, source: 'member-reported-paths', state: 'reported', comparedRuns: 1, incomplete: true, matches: [{ runId: id(9), cardId: partner, paths: ['src/beds.ts'] }] } as TeamMemberCollisionAssessment;

it.each(languages)('sums up a member run and possible collisions in %s', async language => {
  const move = { movedAt: stamp, committedRevision: 2, afterGroupCheck: true };
  for (const [more, found] of [[{}, collision], [{ reviewMove: move }, { ...collision, incomplete: false, differentBasePending: true }], [{ reviewMove: { ...move, afterGroupCheck: false }, changedPaths: ['a.ts', 'b.ts'] }, { ...collision, matches: [] }],
    [{ state: 'running', exitCode: null, changedPaths: [], stopRequestedAt: stamp }, { ...collision, matches: [], differentBasePending: true }],
    ...(['reserved', 'dispatching', 'running', 'failed', 'cancelled', 'expired'] as const).map(state => [{ state, changedPaths: [] }, null] as const)] as const) {
    const host = await show(language, {}, <TeamMemberRunSummary run={{ ...run, ...more } as typeof run} collisionAssessment={found as TeamMemberCollisionAssessment | null} />);
    expect(rest(host, language)).toEqual([]);
    await clearShown();
  }
});

it.each(languages)('releases a card after a checked run in %s and says why it was refused', async language => {
  const studio = { hostedTeamMemberRunForCard: async () => ({ ...run, state: 'running', exitCode: null, changedPaths: [] }), hostedTeamMemberRunCollisions: async () => null,
    resolveHostedTeamMemberRun: async () => { throw new Error("Error invoking remote method 'x': Error: Only the team owner may resolve an uncertain member run."); } };
  const host = await show(language, studio, <CardMemberRunSection projectId={scope.projectId} cardId={cardId} />);
  expect(rest(host, language)).toEqual([]);
  await type(host.querySelector('textarea')!, 'Übersicht der Beete, der Prozess ist weg');
  await act(async () => host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
  await pressText(host, say(language, 'Karte nach Prüfung freigeben'));
  expect(host.querySelector('[role=alert]')?.textContent).toBe(teamRunText.message(language, 'Only the team owner may resolve an uncertain member run.'));
  expect(rest(host, language)).toEqual([]);
});

const memberRun = (state: string, more: object = {}) => ({ runId, actorId: me, actorName: 'Jörg', state, updatedAt: stamp, ...more });
const shownCard = (n: number, more: object = {}) => ({ id: id(n), title: members[0], columnId: 'todo', nextStep: null, priority: 'none', planningArea: null, plannedDueDate: null, runningSince: null, revision: 2, completedAt: null, assigneeMemberId: null, memberRun: null, ...more });
const Dock = (props: Partial<ComponentProps<typeof TeamMemberActivityDock>>) => <TeamMemberActivityDock cards={[]} observedAt={stamp} ownMemberId={me} onOpenCard={() => undefined} {...props} />;

it.each(languages)('shows the runs of the team at the foot of the board in %s', async language => {
  const cards = [shownCard(6, { memberRun: memberRun('running') }), shownCard(7, { memberRun: memberRun('reserved', { runId: id(20) }) }), shownCard(10, { runningSince: stamp }), shownCard(11), shownCard(12)] as unknown as CollaborativeTeamBoard['cards'];
  const recent = [memberRun('succeeded', { cardId: id(11), runId: id(21) }), memberRun('failed', { cardId: id(12), runId: id(22) })] as unknown as CollaborativeTeamBoard['recentMemberRuns'];
  const events = [...kinds.map((kind, index) => event(index + 1, kind)), event(20, 'succeeded', { reviewMove: { movedAt: '2026-03-10T09:05:00.000Z', committedRevision: 3, afterGroupCheck: true } }), event(21, 'failed', { cardId: id(40) })];
  for (const more of [{ cards, recentMemberRuns: recent, events }, { cards, events, offline: true }, { cards, events, eventsError: true }, { eventsError: true }, {},
    { cards: [cards[3]!], localActivity: { [id(11)]: { actorId: me, runId: id(21), output: 'ready', raw: '{}', state: 'Agent nicht gestartet. Der Lauf wurde vor dem Start gestoppt. Die Bestätigung des Teamservers steht aus.' } } }]) {
    const host = await show(language, {}, <Dock {...more} />);
    await press(host, '.board-session-toggle');
    expect(rest(host, language)).toEqual([]);
    for (const scopeButton of host.querySelectorAll<HTMLButtonElement>('.board-session-scope button')) { await act(async () => scopeButton.click()); expect(rest(host, language)).toEqual([]); }
    await clearShown();
  }
});

it.each(languages)('opens the local output of a run in %s', async language => {
  const host = await show(language, {}, <Dock cards={[shownCard(6, { memberRun: memberRun('running') })] as unknown as CollaborativeTeamBoard['cards']} localActivity={{ [cardId]: { actorId: me, runId, output: 'ready', raw: '{}', state: 'Local agent finished.' } }} />);
  await press(host, '.board-session-toggle');
  await press(host, '.team-member-activity-open-log');
  expect(rest(host, language)).toEqual([]);
  expect(host.querySelector('.team-member-activity-work')?.textContent).toContain(memberRunReport(language, 'Local agent finished.'));
});

it('says a local report and that the team server has not confirmed it in the language of the reader', () => {
  const report = 'Lauf gestoppt. Freigabe und Konto prüfen.', open = 'Die Bestätigung des Teamservers steht aus.';
  expect(memberRunReport('de', `${report} ${open}`)).toBe(`${report} ${open}`);
  expect(memberRunReport('en', `${report} ${open}`)).toBe('Run stopped. Check the permission and the account. The team server has not confirmed it yet.');
  expect(memberRunReport('de', 'Local agent finished.')).toBe('Der lokale Agent ist fertig.');
  expect(memberRunReport('ru', 'spawn codex ENOENT')).toBe('spawn codex ENOENT');
});

it('knows every German report about a team run on this device in all languages', () => {
  const source = readFileSync(resolve('src/main/team-member-worker.ts'), 'utf8');
  const reports = [...source.matchAll(/'(\p{Lu}[^'\n]+\.)'/gu)].map(match => match[1]!).filter(report => /[äöüß]|\b(?:der|die|den|keine?|nicht)\b/i.test(report));
  expect(reports).toContain('Ohne Agent auf den Teamstand gebracht. Prüfung und Übernahme stehen noch aus.');
  // Why a stop is not confirmed only appears behind that sentence.
  const known = (report: string) => new Set(languages.map(language => memberRunReport(language, report))).size === languages.length;
  expect(reports.filter(report => !known(report) && !known(`Stopp des lokalen Prozessbaums nicht bestätigt. ${report}`))).toEqual([]);
});

const spent = { inputTokens: 14_000, cachedInputTokens: 12_500, outputTokens: 180 };
const Usage = (props: Partial<ComponentProps<typeof LocalTeamUsage>>) => <LocalTeamUsage {...own} {...props} />;

it.each(languages)('shows what the own runs used in %s', async language => {
  const usage = (runs: object[], truncated = false) => ({ localTeamUsage: async () => ({ runs, truncated }) });
  const context = { addedCharacters: 3330, sourceCount: 2, omittedCharacters: 1, omittedSources: 1 };
  for (const [studio, props] of [[usage([{ cardId, runId, tokens: spent, context }]), { cardId, runId }], [usage([{ cardId, runId, tokens: null, context: { addedCharacters: 0, promptCharacters: 1140 } }]), { cardId, runId }],
    [usage([{ cardId, runId, tokens: spent }, { cardId: partner, runId: id(9), tokens: null }], true), {}], [usage([]), {}], [usage([]), { cardId, runId }], [{ localTeamUsage: async () => { throw new Error('offline'); } }, { cardId }]] as const) {
    const host = await show(language, studio, <Usage {...props} />);
    expect(rest(host, language)).toEqual([]);
    expect(host.textContent).not.toMatch(/\d(?:\.\d{3}) (?:Token|Zeichen)|Eingabe|Ausgabe/);
    await clearShown();
  }
});

it('counts characters by the rules of each language', async () => {
  const studio = { localTeamUsage: async () => ({ runs: [{ cardId, runId, tokens: spent, context: { addedCharacters: 12_002, sourceCount: 1, omittedCharacters: 0, omittedSources: 0 } }], truncated: false }) };
  for (const [language, sentence] of [['de', 'Zusatzkontext beim Start · 12.002 Zeichen · 1 Beitrag'], ['en', 'Extra context at start · 12,002 characters · 1 post'], ['ru', 'Дополнительный контекст при запуске · 12\u00a0002 символа · 1 сообщение']] as const) {
    const host = await show(language, studio, <Usage cardId={cardId} runId={runId} />);
    expect(host.textContent).toContain(sentence);
    await clearShown();
  }
});

it.each(languages)('explains the shared agents and a refused access in %s', async language => {
  const member = { role: 'viewer', id: me, roleRevision: 1, projectAccess: 'read', canManageTask: false, canStartAgent: false };
  const studio = (columns: object[]) => ({ teamWorkspace: async () => ({ member: { ...member, workspaceId: scope.workspaceId }, projects: [{ id: scope.projectId }] }), teamProjectMembers: async () => [member], teamBoard: async () => ({ columns, cards: [], projectPauseState: 'active' }),
    agents: async () => [], locateAgents: async () => [], teamManagerSettings: async () => { throw new Error('offline'); } });
  for (const columns of [[], [{ id: 'a', name: 'Beete für März', startsAgent: true }]]) {
    const host = await show(language, studio(columns), <SharedAgentView {...own} onNavigate={() => undefined} />);
    expect(host.querySelector('.shared-agent-scope')?.textContent).toContain(say(language, 'Automatischer Start auf dem Board'));
    expect(rest(host, language)).toEqual([]);
    await clearShown();
  }
  const lost = await show(language, { ...studio([]), teamProjectMembers: async () => [] }, <SharedAgentView {...own} />);
  expect(lost.querySelector('[role=alert]')?.textContent).toBe(say(language, 'Der Teamzugriff ist nicht bestätigt. Prüfe Verbindung und Projektfreigabe.'));
  expect(rest(lost, language)).toEqual([]);
});

const picture = 'A'.repeat(480 * 300 * 4);
const capture = { sessionId: runId, source: 'agent', image: 'data:image/png;base64,aa', cardTitle: members[0], cardId, capturedAt: new Date().toISOString(), revision: 2 };

it.each(languages)('shares a design image with the owner in %s', async language => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ createImageData: () => ({ data: new Uint8ClampedArray(480 * 300 * 4) }), putImageData: () => undefined } as unknown as CanvasRenderingContext2D);
  const item = { runId: id(9), revision: 2, cardTitle: members[1], cardId, memberId: me, memberName: 'Jörg', sharedAt: Date.now(), expiresAt: Date.now() + 120_000 };
  const list = (more: object = {}) => ({ ...own, owner: false, canShare: true, approvedRevision: 2, items: [item], ...more });
  const studio = (more: object = {}) => ({ teamDesignProofs: async () => [capture], sharedProofs: async () => list(), sharedProofImage: async () => ({ picture, runId: item.runId, expiresAt: item.expiresAt }), cancelTeamProof: async () => undefined,
    previewTeamProof: async () => ({ token: 'once', picture, revision: 2, cardTitle: members[0], expiresAt: item.expiresAt }), ...more });
  const Proofs = () => <TeamDesignProofs scope={own} projectName="Übersicht der Beete" />;
  const author = await show(language, studio(), <Proofs />);
  const shared = () => [...author.querySelectorAll('.design-proof-review, section[aria-label] > h3, section[aria-label] > p, .design-proof-actions')].map(part => part.textContent).join(' ');
  await pressText(author, say(language, 'Bild für Owner prüfen'));
  expect(shared()).toContain(say(language, 'Dieses Bild mit dem Owner teilen'));
  expect(shared()).toContain(say(language, 'Deine Bildfreigaben'));
  expect(leftInGerman(author.querySelector('.design-proof-review')!, language, teamRunText, members)).toEqual([]);
  await clearShown();
  const owner = await show(language, studio({ teamDesignProofs: async () => [], sharedProofs: async () => list({ owner: true, canShare: false }) }), <Proofs />);
  await pressText(owner, say(language, 'Bild ansehen'));
  expect(owner.querySelector('canvas')?.getAttribute('aria-label')).toBe(say(language, 'Für den Owner sichtbares Bild zu {0}', members[1]!));
  // The captures of the own device below belong to DesignProofs.
  const seen = owner.querySelector<HTMLElement>(`section[aria-label="${say(language, 'Bildfreigaben')}"]`)!;
  expect(leftInGerman(seen, language, teamRunText, members)).toEqual([]);
  await clearShown();
  for (const [reason, wording] of [[PROOF_DENIED, PROOF_DENIED], [PROOF_UNAVAILABLE, PROOF_UNAVAILABLE], ['Bitte aktualisieren.', 'Bitte den Teamserver für die Bildfreigabe aktualisieren.'], ['else', 'Bildfreigabe konnte nicht bestätigt werden. Prüfe Verbindung und Projektzugriff.']] as const) {
    const refused = await show(language, studio({ sharedProofs: async () => { throw new Error(reason); } }), <Proofs />);
    expect(refused.querySelector('[role=alert]')?.textContent).toBe(say(language, wording));
    await clearShown();
  }
});

it.each(languages)('prepares an own idea for the team in %s', async language => {
  const workspace = (more: object = {}) => ({ workspaceName: 'Jörg', member: { id: me, workspaceId: scope.workspaceId, role: 'editor' }, projects: [{ id: scope.projectId, name: 'Garden', canEditDraft: true, ...more }] });
  const Draft = () => <HostedDraftPreview {...own} source="manual" onDismiss={() => undefined} onShared={() => undefined} />;
  const studio = (more: object = {}) => ({ teamWorkspace: async () => workspace(), shareBrainstormFeature: async () => { throw new Error('lost'); }, ...more });
  await show(language, studio(), <Draft />);
  const page = document.body, ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const [title, text] = [page.querySelector('input')!, page.querySelector('textarea')!];
  expect(rest(page, language)).toEqual([]);
  await type(title, 'x'.repeat(5000)); expect(rest(page, language)).toEqual([]);
  await type(title, members[0]!); await type(text, 'x'.repeat(50_000)); expect(rest(page, language)).toEqual([]);
  await type(text, members[1]!); expect(rest(page, language)).toEqual([]);
  await pressText(page, say(language, 'Abbrechen'));
  expect(ask).toHaveBeenCalledWith(say(language, 'Ungespeicherte Idee verwerfen?'));
  await pressText(page, say(language, 'Im Team-Whiteboard teilen'));
  expect(page.querySelector('[role=alert]')?.textContent).toBe(say(language, 'Teilen nicht bestätigt. Prüfe das Whiteboard und offene Änderungen, bevor du den Entwurf erneut teilst.'));
  expect(rest(page, language)).toEqual([]);
  await clearShown();
  for (const more of [{ teamWorkspace: async () => workspace({ canEditDraft: false }) }, { teamWorkspace: async () => { throw new Error('offline'); } }]) {
    await show(language, studio(more), <Draft />);
    expect(rest(document.body, language)).toEqual([]);
    await clearShown();
  }
});

const proposal: TeamManagerProposal = { source: 'evidence', cardIds: [cardId, partner], expectedCards: { [cardId]: 2, [partner]: 2 }, reason: 'Die Aufträge nennen denselben API-Pfad.',
  agreement: 'Klärt für die gemeinsame Route die Anfrage, die Antwort und das Verhalten bei Fehlern. Prüft beide Seiten mit demselben Beispiel.' };
const advice: TeamManagerProposal = { ...proposal, source: 'manager', reason: 'Die zweite Aufgabe könnte ein Ergebnis der ersten benötigen.', suggestedPredecessorId: cardId };
const check = { kind: 'json-fields' as const, mappingCardId: cardId, recordsCardId: partner, mappingFile: 'map.json', recordsFile: 'beds.json' };
const group = (more: object = {}): TeamManagerGroupStatus => ({ groupId: id(30), revision: 3, agreement: 'Übersicht der Beete', cardIds: [cardId, partner], expectedCards: { [cardId]: 2, [partner]: 2 }, expectedMessages: 1, stale: false, locked: false,
  state: 'waiting', detail: 'Startet jede beteiligte Karte mit der aktuellen Absprache.', runs: [{ cardId, runId, at: stamp, state: 'finished', digest: 'c'.repeat(64) }, { cardId: partner, runId: null, at: null, state: 'waiting' }], ...more }) as TeamManagerGroupStatus;
const teamCards = (first: object = {}, second: object = {}) => [shownCard(6, first), shownCard(7, { title: members[1], ...second })];
const teamBoard = (cards = teamCards()) => ({ projectName: 'Garden', projectPauseState: 'active', queueState: 'off', columns: [{ id: 'todo', name: 'Garden' }], recentMemberRuns: [], observedAt: stamp, truncated: false, cards }) as unknown as CollaborativeTeamBoard;
const overview = (more: object = {}): TeamManagerCoordinationOverview => ({ ...scope, canManage: true, canAnalyze: false, truncated: true, proposals: [], groups: [], ...more }) as TeamManagerCoordinationOverview;
const manager = (report: TeamManagerCoordinationOverview, more: object = {}) => ({ teamManagerCoordination: async () => report, saveTeamCoordination: async () => { throw new Error('else'); }, ...more });
const nothing = () => undefined;
const Manager = (props: Partial<ComponentProps<typeof TeamManagerCoordination>>) => <TeamManagerCoordination {...scope} memberId={me} board={teamBoard()} offline={false} refresh={0} cardEditing={false} standalone
  onEditing={nothing} onSelect={nothing} onSaved={nothing} onAccessDenied={nothing} onOpenCard={nothing} {...props} />;

it.each(languages)('shows how the cards of a team depend on each other in %s', async language => {
  const asked = (askedHere: boolean) => ({ coordination: { id: id(30), openQuestions: 1, askedHere } });
  const gate = { runGate: { canStart: false, dependencies: [{ prerequisiteCardId: cardId, status: 'blocked' }] } };
  const finished = [{ cardId, runId, at: stamp, state: 'finished', digest: 'c'.repeat(64) }, { cardId: partner, runId: id(9), at: stamp, state: 'finished', digest: 'd'.repeat(64) }];
  for (const [report, board] of [
    [overview(), teamBoard()], [overview({ proposals: [proposal] }), teamBoard()], [overview({ proposals: [advice] }), teamBoard()],
    [overview({ groups: [group()] }), teamBoard()], [overview({ groups: [group()] }), teamBoard(teamCards(asked(true), asked(true)))], [overview({ groups: [group()] }), teamBoard(teamCards(asked(true)))],
    [overview({ groups: [group()] }), teamBoard(teamCards({}, gate))], [overview({ groups: [group({ stale: true, state: 'blocked' })] }), teamBoard()], [overview({ groups: [group({ locked: true })] }), teamBoard()],
    [overview({ groups: [group({ check, state: 'passed', runs: finished, detail: 'Alle zugeordneten Felder sind in jedem Datensatz mit einheitlichem Datentyp und ohne null vorhanden.' })] }), teamBoard()],
    [overview({ groups: [group({ check, state: 'passed', detail: 'Der npm-Test am gemeinsamen Commit aller Karten war erfolgreich.', runs: finished, combinedTest: { state: 'passed', head: 'b'.repeat(40), at: stamp, detail: '' } })] }), teamBoard()],
    [overview({ groups: [group({ cardIds: [cardId, partner, id(44)], expectedCards: { [cardId]: 2, [partner]: 2, [id(44)]: 2 }, state: 'failed', runs: ['failed', 'uncertain', 'running'].map((state, index) => ({ cardId: [cardId, partner, id(44)][index], runId: id(50 + index), at: stamp, state })) })] }), teamBoard(teamCards(asked(true)))],
    ...(['running', 'failed', 'blocked', 'unchecked'] as const).map(state => [overview({ groups: [group({ state, runs: finished })] }), teamBoard()] as const),
  ] as const) {
    const host = await show(language, manager(report), <Manager board={board} />);
    expect(host.querySelector('.manager-toggle')).not.toBeNull();
    expect(rest(host, language)).toEqual([]);
    await clearShown();
  }
});

it.each(languages)('starts the draft of an agreement in %s and sets up its field check', async language => {
  const host = await show(language, manager(overview({ proposals: [advice] })), <Manager />);
  await pressText(host, say(language, 'Vorschlag prüfen'));
  const text = host.querySelector<HTMLTextAreaElement>('.manager-agreement textarea')!;
  expect(text.value).toBe(teamRunText.message(language, advice.agreement));
  expect(text.value).not.toBe(advice.agreement);
  expect(rest(host, language)).toEqual([]);
  await type(host.querySelector<HTMLSelectElement>('.manager-order-choice select')!, cardId);
  await act(async () => host.querySelector<HTMLInputElement>('.manager-check-toggle input')!.click());
  await type(host.querySelector<HTMLSelectElement>('.manager-check select')!, cardId);
  expect(rest(host, language)).toEqual([]);
  const [mapping, records] = host.querySelectorAll<HTMLInputElement>('.manager-check input');
  await type(mapping!, 'beds.json'); await type(records!, 'beds.json'); expect(rest(host, language)).toEqual([]);
  await type(records!, '/etc/beds'); expect(rest(host, language)).toEqual([]);
  await type(records!, 'sizes.json'); expect(rest(host, language)).toEqual([]);
  await press(host, '.manager-agreement button[type=submit]');
  await act(async () => { host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await openAll(host);
  expect(host.querySelector('[role=alert]')?.textContent).toBe(say(language, 'Änderung nicht bestätigt. Prüfe die beteiligten Karten und die aktuelle Absprache.'));
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('keeps a confirmed agreement as the team wrote it in %s', async language => {
  const host = await show(language, manager(overview({ groups: [group({ check })] })), <Manager />);
  await pressText(host, say(language, 'Feldprüfung ändern'));
  expect(host.querySelector<HTMLTextAreaElement>('.manager-agreement textarea')!.value).toBe('Übersicht der Beete');
  await act(async () => host.querySelector<HTMLInputElement>('.manager-check-toggle input')!.click());
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('says in %s that the overview is offline or missing', async language => {
  for (const [reason, props] of [['Coordinator is unavailable.', {}], ['else', {}], ['else', { offline: true }], ['else', { workflow: true, standalone: false }]] as const) {
    const host = await show(language, manager(overview(), { teamManagerCoordination: async () => { throw new Error(reason); } }), <Manager {...props} />);
    expect(rest(host, language)).toEqual([]);
    await clearShown();
  }
});
