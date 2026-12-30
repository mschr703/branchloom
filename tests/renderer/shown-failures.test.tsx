// @vitest-environment jsdom
import { act, useState } from 'react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TeamProjectMember } from '../../src/main/team-remote-client';
import type { DesignGuide } from '../../src/shared/design-guide';
import type { Card, ProjectSnapshot } from '../../src/shared/types';
import type { LanguagePreference } from '../../src/renderer/language';
import type { Mutate } from '../../src/renderer/components/shared';
import { AgentBrowserSettings } from '../../src/renderer/components/AgentBrowserSettings';
import { AgentQuestions } from '../../src/renderer/components/AgentQuestions';
import { AgentView } from '../../src/renderer/components/AgentView';
import { BatchResults } from '../../src/renderer/components/BatchResults';
import { BrainstormConversation, useBrainstorm } from '../../src/renderer/components/BrainstormConversation';
import { IdeaComposer } from '../../src/renderer/components/IdeaComposer';
import { BrowserView } from '../../src/renderer/components/BrowserView';
import { PageMarkNote, usePageMarks } from '../../src/renderer/components/CardPageMark';
import { useCardPreview } from '../../src/renderer/components/CardPreviewPane';
import { CardPullRequest } from '../../src/renderer/components/CardPullRequest';
import { CardSchedulePanel } from '../../src/renderer/components/CardSchedulePanel';
import { CardScriptRun } from '../../src/renderer/components/CardScriptRun';
import { CommandTerminalView } from '../../src/renderer/components/CommandTerminalView';
import { CrossProjectInbox } from '../../src/renderer/components/CrossProjectInbox';
import { DesignConversation } from '../../src/renderer/components/DesignConversation';
import { DesignGuidePanel } from '../../src/renderer/components/DesignGuidePanel';
import { ProjectAgentRights } from '../../src/renderer/components/ProjectAgentRights';
import { ProjectCardFolders } from '../../src/renderer/components/ProjectCardFolders';
import { ProjectCardScripts } from '../../src/renderer/components/ProjectCardScripts';
import { ProjectDirectReviewRoute } from '../../src/renderer/components/ProjectDirectReviewRoute';
import { ProjectFolderExtras } from '../../src/renderer/components/ProjectFolderExtras';
import { ProjectFolderField } from '../../src/renderer/components/ProjectFolderField';
import { ProjectGitDefaults } from '../../src/renderer/components/ProjectGitDefaults';
import { QueueStartPreview } from '../../src/renderer/components/QueueStartPreview';
import { TeamAgentSetupPanel, TeamAgentStartControl } from '../../src/renderer/components/TeamAgentSetupPanel';
import { TeamBoardShare } from '../../src/renderer/components/TeamBoardShare';
import { TeamCalendarView } from '../../src/renderer/components/TeamCalendarView';
import { TeamCardColumnControl } from '../../src/renderer/components/TeamCardColumnControl';
import { TeamCardPlanningControl } from '../../src/renderer/components/TeamCardPlanningControl';
import { TeamCardTitleControl } from '../../src/renderer/components/TeamCardTitleControl';
import { shownFailure } from '../../src/renderer/phrase-book';
import { clearShown, press, show } from './shown-language';

vi.mock('../../src/renderer/components/ApiContractPanel', () => ({ ApiContractPanel: () => null }));
afterEach(clearShown);

const languages = ['de', 'en', 'fr', 'zh-CN', 'ru'] as const satisfies readonly LanguagePreference[];
const now = '2026-12-23T08:00:00.000Z';
const card = { id: 'card', projectId: 'project', columnId: 'todo', title: 'Tomaten', description: '', priority: 'none', labels: [], wireframeRequired: false,
  position: 0, createdAt: now, updatedAt: now, archivedAt: null, plannedDueDate: null, completedAt: null } as unknown as Card;
const snapshot = { project: { id: 'project', name: 'Garden', path: '/garden' }, cards: [], columns: [], agents: [], sessions: [], workflows: [] } as unknown as ProjectSnapshot;
const mutate: Mutate = action => action();
/** This is how a refusal of the main process arrives in the window. */
const refuses = (message: string) => vi.fn(async () => { throw new Error(`Error invoking remote method 'studio:call': Error: ${message}`); });

async function enter(host: HTMLElement, selector: string, value: string) {
  const field = host.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

function Preview() {
  const { button, pane } = useCardPreview(card);
  return <>{pane}{button}</>;
}
function Mark() {
  const marks = usePageMarks('card');
  return <><button type="button" className="mark" onClick={() => marks.start(false)} /><PageMarkNote marks={marks} target={{ running: null, next: null, draft: () => {} }} onDrafted={() => {}} /></>;
}

function Ideas() {
  const [message, setMessage] = useState('Beete');
  const [busy, setBusy] = useState(false);
  const chat = useBrainstorm({ projectId: 'project' }, setBusy, async () => '');
  return <BrainstormConversation chat={chat} busy={busy}>
    <IdeaComposer agents={[{ id: 'planner', kind: 'codex', name: 'Nora', command: 'codex', args: [], model: null, enabled: true }]}
      value={message} onChange={setMessage} limit={500} placeholder="" label="Ideas" send="Send" busy={busy} question={chat.question} onSend={chat.ask} />
  </BrainstormConversation>;
}
const browser = { tabs: [], activeTabId: null, url: '', title: '', loading: false, canGoBack: false, canGoForward: false, error: null, diagnostics: [], space: { key: '', showsEarlier: false, earlier: null } };
const teamCard = { workspaceId: 'team', projectId: 'project', onReload: async () => {} };

interface Case {
  name: string;
  message: string;
  /** The language that shows it word for word. The team has kinder words for some of them in every language. */
  own: LanguagePreference | null;
  call: string;
  view: (language: LanguagePreference) => ReactNode;
  studio?: object;
  /** Typed or chosen before the press. */
  enter?: readonly [selector: string, value: string];
  press?: string;
}

const cases: Case[] = [
  { name: 'joint results', message: 'Project not found', own: 'en', call: 'resultBatchCandidates', press: '.result-action-title',
    view: language => <BatchResults projectId="project" language={language} version={0} onIntegrated={() => {}} /> },
  { name: 'dates of a card', message: 'Karte gehört inzwischen zu einem anderen Projekt.', own: 'de', call: 'cardScheduleEvents',
    view: () => <CardSchedulePanel card={card} mutate={mutate} /> },
  { name: 'inbox of all projects', message: 'Project not found', own: 'en', call: 'globalInboxItems',
    view: () => <CrossProjectInbox onOpen={() => {}} /> },
  { name: 'rights of the agents', message: 'Pause the project queue before changing Codex workflow access.', own: 'en', call: 'projectCodexWorkflowAccess',
    view: language => <ProjectAgentRights projectId="project" language={language} /> },
  { name: 'target after a run', message: 'Review-Route wurde inzwischen geändert. Lade die Einstellungen neu.', own: 'de', call: 'directReviewRoute',
    studio: { snapshot: vi.fn(async () => snapshot) }, view: language => <ProjectDirectReviewRoute projectId="project" language={language} /> },
  { name: 'project folder', message: 'Project path must be a folder', own: 'en', call: 'chooseProjectFolder', press: '.project-folder-field button',
    view: () => <ProjectFolderField id="folder" value="" onChange={() => {}} onError={() => {}} /> },
  { name: 'agents', message: 'Project not found', own: 'en', call: 'agentCardMetadataEnabled',
    studio: { agentCardMetadataAvailable: vi.fn(async () => true), agentCardMetadataAudit: vi.fn(async () => []), agentCapabilityEvidence: vi.fn(async () => []),
      detectAgents: vi.fn(async () => []) },
    view: () => <AgentView snapshot={snapshot} mutate={mutate} /> },
  { name: 'questions of the agents', message: 'Question revision changed; refresh the inbox.', own: 'en', call: 'agentQuestions',
    view: () => <AgentQuestions projectId="project" onOpenCard={() => {}} onOpenSession={() => {}} /> },
  { name: 'Git defaults', message: 'Git-Vorgaben brauchen einen Projektordner in einem Git-Repository.', own: 'de', call: 'gitDefaults',
    view: language => <ProjectGitDefaults projectId="project" language={language} /> },
  { name: 'files for new folders', message: 'Git konnte die ignorierten Dateien nicht prüfen.', own: 'de', call: 'folderExtras',
    view: language => <ProjectFolderExtras projectId="project" language={language} /> },
  { name: 'start of the queue', message: 'Choose a standalone route for the queue.', own: 'en', call: 'queueStartPreview',
    view: language => <QueueStartPreview projectId="project" templateId="route" hours={0} language={language} mutate={mutate} onClose={() => {}} /> },
  { name: 'pull request of a card', message: 'Kein Zugriff bei GitHub, oder der Pull Request wurde dort nicht gefunden.', own: 'de', call: 'readCardPullRequest', press: 'button',
    studio: { cardPullRequest: vi.fn(async () => ({ cardId: 'card', repository: 'garden/beds', branch: 'beds', linked: 7, refresh: false })) }, view: () => <CardPullRequest cardId="card" /> },
  { name: 'folders of the cards', message: 'Ein früheres Aufräumen dieser Karte ist noch nicht fertig. Bitte Branchloom neu starten.', own: 'de', call: 'cardFolders', press: 'button',
    view: language => <ProjectCardFolders projectId="project" language={language} /> },
  { name: 'scripts for card folders', message: 'Git konnte die Dateien des Skripts nicht lesen.', own: 'de', call: 'cardScripts',
    view: language => <ProjectCardScripts projectId="project" language={language} /> },
  { name: 'running script of a card', message: 'Dieses Skript gibt es nicht.', own: 'de', call: 'endCardScript', press: 'button',
    studio: { runningCardScript: vi.fn(async () => ({ kind: 'prepare', step: 'npm ci' })) }, view: () => <CardScriptRun cardId="card" /> },
  { name: 'page next to a card', message: 'Die Webvorschau ist nicht verfügbar.', own: 'de', call: 'cardPage', press: '.card-preview-toggle',
    studio: { browserState: vi.fn(async () => ({ tabs: [], space: { key: '' } })), onBrowserState: () => () => {}, browserSetVisible: vi.fn(async () => {}), browserSetBounds: vi.fn(async () => {}) }, view: () => <Preview /> },
  { name: 'mark on a page', message: 'Diese Seite lässt sich nicht markieren. Lade sie neu und versuche es noch einmal.', own: 'de', call: 'markCardPage', press: '.mark',
    studio: { cancelPageMark: vi.fn(async () => {}) }, view: () => <Mark /> },
  { name: 'project terminal', message: 'Das Teamprojekt ist nicht mehr verfügbar.', own: 'de', call: 'commandTerminals',
    studio: { commandTerminalTargets: vi.fn(async () => []), onCommandTerminalEvent: () => () => {} },
    view: () => <CommandTerminalView projectId="project" columns={[]} onOpenCard={() => {}} /> },
  { name: 'browser of the agents', message: 'Agent browser policy is invalid.', own: 'en', call: 'agentBrowserPolicy',
    studio: { agentBrowserAvailable: vi.fn(async () => true) }, view: language => <AgentBrowserSettings projectId="project" language={language} /> },
  { name: 'built-in browser', message: 'Diesem Projekt sind keine früheren Tabs zugeordnet.', own: 'de', call: 'browserUse',
    studio: { onBrowserState: () => () => {}, discardBugCapture: vi.fn(async () => {}), browserSetVisible: vi.fn(async () => browser), browserSetBounds: vi.fn(async () => {}) },
    view: () => <BrowserView active owner={{ kind: 'project', projectId: 'project' }} /> },
  { name: 'guests on the board', message: 'Board listener is not running.', own: 'en', call: 'teamBoardInvites',
    studio: { teamBoardComments: vi.fn(async () => []) }, view: language => <TeamBoardShare projectId="project" language={language} /> },
  { name: 'idea discussion', message: 'Das Ideengespräch läuft bereits.', own: 'de', call: 'brainstormIdeas', press: '.ideas-ask-send', view: () => <Ideas />,
    studio: { workflowAgentSettings: async () => ({ agentId: 'planner', model: null, effort: null }) } },
  { name: 'design rules', message: 'Ungültige Designregeln vom Teamserver.', own: 'de', call: 'designGuide', view: () => <DesignGuidePanel projectId="project" /> },
  { name: 'dates of a team', message: 'This project calendar has reached its current 500-event limit.', own: null, call: 'teamCalendarEvents',
    view: () => <TeamCalendarView workspaceId="team" projectId="project" currentMemberId="mia" canManage={false} members={[]} cards={[]} onOpenCard={() => {}} /> },
  { name: 'column of a team card', message: 'Team action is not permitted.', own: null, call: 'moveTeamCard', enter: ['select', 'done'], press: 'button',
    view: () => <TeamCardColumnControl expectedMemberId="member" {...teamCard} card={{ id: 'card', columnId: 'todo', revision: 1 }} columns={[{ id: 'todo', name: 'Offen' }, { id: 'done', name: 'Fertig' }]} canStartAgent={false} /> },
  { name: 'title of a team card', message: 'Team action is not permitted.', own: null, call: 'setTeamCardTitle', enter: ['input', 'Tomaten gießen'], press: 'button',
    view: () => <TeamCardTitleControl {...teamCard} card={{ id: 'card', title: 'Tomaten', revision: 1 }} /> },
  { name: 'plan of a team card', message: 'Team action is not permitted.', own: null, call: 'setTeamCardPlanning', enter: ['input', 'Beete'], press: 'button',
    view: () => <TeamCardPlanningControl {...teamCard} card={{ id: 'card', planningArea: null, nextStep: null, revision: 1 }} canApply /> },
  { name: 'folder for team work', message: 'Der lokale Teamordner muss privat sein.', own: 'de', call: 'teamAgentSetup',
    view: () => <TeamAgentSetupPanel workspaceId="team" projectId="project" /> },
  { name: 'start rights of a member', message: 'Für dieses Projekt fehlt die Startberechtigung. Bitte den Owner um Freigabe.', own: 'de', call: 'setTeamAgentStart', press: 'button',
    view: () => <TeamAgentStartControl workspaceId="team" projectId="project" onSaved={() => {}}
      member={{ id: 'mia', displayName: 'Mia', role: 'member', roleRevision: 1, canStartAgent: false } as unknown as TeamProjectMember} /> },
];

describe.each(cases)('$name', ({ message, own, call, view, studio, enter: entry, press: selector }) => {
  it.each(languages)('says in %s why it was refused', async language => {
    const refusal = refuses(message);
    const host = await show(language, { ...studio, [call]: refusal }, view(language));
    if (entry) await enter(host, ...entry);
    if (selector) await press(host, selector);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(refusal).toHaveBeenCalled();
    const wanted = shownFailure(language, message);
    expect(wanted === message).toBe(language === own);
    const shown = [...host.querySelectorAll('[role=alert]')].map(element => element.textContent!);
    expect(shown.join('\n')).toContain(wanted);
    expect(host.textContent).not.toContain('Error invoking');
  });
});

it.each(languages)('says in %s why the design agent gave no answer', async language => {
  const message = 'Der Designagent hat keine gültige Antwort geliefert.';
  const guide = { projectId: 'project', workspaceId: null, revision: 1, draft: { text: '', requestScreenshot: false }, approved: null, history: [] } satisfies DesignGuide;
  const host = await show(language, {}, <DesignConversation active guide={guide} remote={false} profile={null} busy={false} sending={false} ready canClear question="Farben?"
    failure={`Error invoking remote method 'studio:discussDesign': Error: ${message}`} notice="" proposal={false} conflict={false}
    onChange={() => {}} onAsk={() => {}} onClear={() => {}} onReview={() => {}} onReload={() => {}} />);
  const wanted = shownFailure(language, message);
  expect(wanted === message).toBe(language === 'de');
  expect(host.querySelector('[role=alert] p')!.textContent).toBe(wanted);
});

it('keeps an unknown report in its own words', () => {
  for (const language of languages) expect(shownFailure(language, new Error("Error invoking remote method 'x': Error: fatal: bad object 12ab"))).toBe('fatal: bad object 12ab');
});
