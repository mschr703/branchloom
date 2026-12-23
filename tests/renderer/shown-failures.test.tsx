// @vitest-environment jsdom
import { act } from 'react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Card, ProjectSnapshot } from '../../src/shared/types';
import type { LanguagePreference } from '../../src/renderer/language';
import type { Mutate } from '../../src/renderer/components/shared';
import { AgentQuestions } from '../../src/renderer/components/AgentQuestions';
import { AgentView } from '../../src/renderer/components/AgentView';
import { BatchResults } from '../../src/renderer/components/BatchResults';
import { PageMarkNote, usePageMarks } from '../../src/renderer/components/CardPageMark';
import { useCardPreview } from '../../src/renderer/components/CardPreviewPane';
import { CardPullRequest } from '../../src/renderer/components/CardPullRequest';
import { CardSchedulePanel } from '../../src/renderer/components/CardSchedulePanel';
import { CardScriptRun } from '../../src/renderer/components/CardScriptRun';
import { CommandTerminalView } from '../../src/renderer/components/CommandTerminalView';
import { CrossProjectInbox } from '../../src/renderer/components/CrossProjectInbox';
import { ProjectAgentRights } from '../../src/renderer/components/ProjectAgentRights';
import { ProjectCardFolders } from '../../src/renderer/components/ProjectCardFolders';
import { ProjectCardScripts } from '../../src/renderer/components/ProjectCardScripts';
import { ProjectDirectReviewRoute } from '../../src/renderer/components/ProjectDirectReviewRoute';
import { ProjectFolderExtras } from '../../src/renderer/components/ProjectFolderExtras';
import { ProjectFolderField } from '../../src/renderer/components/ProjectFolderField';
import { ProjectGitDefaults } from '../../src/renderer/components/ProjectGitDefaults';
import { QueueStartPreview } from '../../src/renderer/components/QueueStartPreview';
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

function Preview() {
  const { button, pane } = useCardPreview(card);
  return <>{pane}{button}</>;
}
function Mark() {
  const marks = usePageMarks('card');
  return <><button type="button" className="mark" onClick={() => marks.start(false)} /><PageMarkNote marks={marks} target={{ running: null, next: null, draft: () => {} }} onDrafted={() => {}} /></>;
}

interface Case {
  name: string;
  message: string;
  /** The language the main process says it in. */
  own: LanguagePreference;
  call: string;
  view: (language: LanguagePreference) => ReactNode;
  studio?: object;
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
];

describe.each(cases)('$name', ({ message, own, call, view, studio, press: selector }) => {
  it.each(languages)('says in %s why it was refused', async language => {
    const refusal = refuses(message);
    const host = await show(language, { ...studio, [call]: refusal }, view(language));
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

it('keeps an unknown report in its own words', () => {
  for (const language of languages) expect(shownFailure(language, new Error("Error invoking remote method 'x': Error: fatal: bad object 12ab"))).toBe('fatal: bad object 12ab');
});
