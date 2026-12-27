import { useCallback, useEffect, useRef, useState } from 'react';
import { stepUsesOwnFolder, type CardWorkspaceChoice, type CardWorkspaceView } from '../../shared/card-workspace';
import type { Card, ProjectSnapshot, Workflow } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { cardWorkspaceCopy } from './card-workspace-language';
import { startTargetText } from './start-target-language';
import type { Mutate } from './shared';
import { baseOptions, packedBase, packedBranch, shortCommit, TeamBaseFields } from './TeamCardBase';
import './card-workspace.css';

export interface CardWorkspaceState {
  view: CardWorkspaceView | null;
  failed: boolean;
  /** Only then does a start do what the card says. */
  ready: boolean;
  own: boolean;
  /** The choice on its way to the project. It is shown already, and nothing starts before it is saved. */
  saving: CardWorkspaceChoice | null;
  save: (choice: CardWorkspaceChoice, send: () => Promise<CardWorkspaceView | null>) => Promise<boolean>;
  reload: () => void;
}

/** Reads where the next run of a card works. `changed` asks for a new look, for example after a run. */
export function useCardWorkspace(card: Card, changed: string, active = true): CardWorkspaceState {
  const [known, setKnown] = useState<CardWorkspaceView | null>(null);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [sent, setSent] = useState<{ cardId: string; choice: CardWorkspaceChoice } | null>(null);
  const latest = useRef(0);
  const cardId = card.id, open = useRef(cardId);
  open.current = cardId;
  useEffect(() => {
    const turn = ++latest.current;
    setFailedFor(null);
    if (!active) { setKnown(null); return; }
    window.studio.cardWorkspace?.(cardId).then(
      view => { if (turn === latest.current) setKnown(view); },
      () => { if (turn === latest.current) { setKnown(null); setFailedFor(cardId); } });
    return () => { latest.current++; };
  }, [cardId, changed, round, active]);
  const view = known?.cardId === cardId ? known : null;
  const saving = sent?.cardId === cardId ? sent.choice : null;
  async function save(choice: CardWorkspaceChoice, send: () => Promise<CardWorkspaceView | null>) {
    if (saving) return false;
    setSent({ cardId, choice });
    try {
      // Without an answer the app has shown the reason, and the saved choice stays selected.
      const next = await send();
      if (next && open.current === cardId) { latest.current++; setKnown(next); }
      return Boolean(next);
    } finally { setSent(current => current?.cardId === cardId ? null : current); }
  }
  return { view, failed: failedFor === cardId, own: view?.own ?? false, saving, save,
    ready: Boolean(view && !saving && (!view.own || ownFolderReady(view))),
    reload: useCallback(() => setRound(value => value + 1), []) };
}

export function ownFolderReady(view: CardWorkspaceView) {
  return view.repository && (view.existing || !view.baseMissing);
}

export function ownFolderIssue(view: CardWorkspaceView, language: LanguagePreference): string {
  const t = cardWorkspaceCopy(language);
  if (!view.repository) return t('noGitOwn');
  if (view.choice.team) return t('teamMissing', { base: view.choice.team.branch, commit: shortCommit(view.choice.team.commit) });
  if (!view.branches.length && !view.existing && !view.choice.baseRef && (view.baseMissing === view.checkedOut || view.baseMissing === 'HEAD'))
    return startTargetText.text(language, 'Für eine eigene Arbeitskopie fehlt der erste Commit. Speichere den ersten Stand in Git oder wähle den Projektordner.');
  return t(view.existing ? 'baseGone' : 'baseMissing', { base: view.baseMissing ?? 'HEAD' });
}

/** Folder and base branch of this card, with what they mean for the next start. */
export function CardWorkspaceSettings({ language, workspace, card, running, mutate }: { language: LanguagePreference; workspace: CardWorkspaceState; card: Card; running: boolean; mutate: Mutate }) {
  const t = cardWorkspaceCopy(language);
  const { view, saving } = workspace;
  const [teamDraft, setTeamDraft] = useState<string | null | undefined>(undefined);
  if (workspace.failed) return <p className="inline-error" role="alert">{t('unread')} <button className="text-button" type="button" onClick={workspace.reload}>{t('again')}</button></p>;
  if (!view) return null;
  // A field that is locked while saving would drop the focus, and Escape would no longer close the card.
  const choice = saving ?? view.choice, locked = Boolean(card.archivedAt), team = choice.team ?? null;
  const folder = (own: boolean) => t(own ? 'own' : 'project');

  function save(change: Partial<CardWorkspaceChoice>) {
    const wish = { ...choice, ...change };
    return workspace.save(wish, () => mutate(() => window.studio.setCardWorkspace({ projectId: card.projectId, cardId: card.id, choice: wish })));
  }

  // In a team the base belongs to the card for everybody. An existing folder keeps the one it started from.
  const shared = view.inTeam && view.repository && !view.existing && (!view.repositoryBases || Boolean(team));
  const offered = shared && !view.repositoryBases ? view.branches : [];
  const current = packedBase(team), options = baseOptions(team, offered);
  // A branch that moved on meanwhile is no longer what the person saw.
  const wanted = teamDraft === undefined || (teamDraft && !options.some(item => item.value === teamDraft)) ? current : teamDraft;
  const earlier = offered.find(item => item.ref === view.earlierBase);

  async function saveTeamBase() {
    if (await workspace.save(choice, () => mutate(() => window.studio.setCardWorkspace({ projectId: card.projectId, cardId: card.id, choice,
      base: { ref: options.find(item => item.value === wanted)?.ref ?? null, seenAt: team?.at ?? null } })))) setTeamDraft(undefined);
  }

  if (!view.repository && choice.folder !== 'own') return <p className="field-help">{t('noGit')}</p>;
  const known = !choice.baseRef || view.branches.some(item => item.ref === choice.baseRef);
  return <section className="card-workspace" aria-label={t('title')}>
    <label className="field-label">{t('folder')}<select aria-label={t('folder')} value={choice.folder ?? ''} disabled={locked || Boolean(team)} onChange={event => void save({ folder: (event.target.value || null) as CardWorkspaceChoice['folder'] })}>
      <option value="">{t(view.standardOwn && view.ranBefore ? 'asBefore' : 'standard', { value: folder(view.standardOwn) })}</option>
      <option value="own" disabled={!view.repository}>{t('own')}</option>
      <option value="project">{t('project')}</option>
    </select></label>
    {shared && <TeamBaseFields language={language} base={team} byName={team?.byName} moved={offered.length ? view.moved : null} branches={offered}
      standard={t('standard', { value: (view.own ? view.standardBase : view.checkedOut) ?? t('noBranch') })} value={wanted} pending={wanted !== current} busy={false} disabled={locked} onChoose={setTeamDraft} onSave={() => void saveTeamBase()} />}
    {earlier && wanted === current && <p className="field-help">{t('earlierBase', { base: earlier.name })} <button type="button" className="text-button" onClick={() => setTeamDraft(packedBranch(earlier))}>{t('takeBranch')}</button></p>}
    {!view.inTeam && view.own && view.repository && (!view.existing || view.baseMissing) && <label className="field-label">{t('base')}<select aria-label={t('base')} value={choice.baseRef ?? ''} disabled={locked} onChange={event => void save({ baseRef: event.target.value || null })}>
      <option value="">{t('standard', { value: view.standardBase ?? t('noBranch') })}</option>
      {!known && <option value={choice.baseRef!}>{t('missingBranch', { base: choice.baseRef!.replace(/^refs\/(?:heads|remotes)\//, '') })}</option>}
      {view.branches.map(item => <option key={item.ref} value={item.ref}>{item.name}</option>)}
    </select></label>}
    {saving ? <p className="field-help" role="status">{t('saving')}</p>
      : !view.repository || view.own && !ownFolderReady(view) || team && view.baseMissing ? <p className="inline-error" role="alert">{ownFolderIssue(view, language)}{' '}
          <button type="button" className="text-button" onClick={workspace.reload}>{t('again')}</button></p>
      : shared && (team || wanted !== current) ? null
      : view.own && view.baseMissing ? <p className="inline-error" role="alert">{t(view.existing ? 'baseGone' : 'baseMissing', { base: view.baseMissing })}</p>
      : <p className="field-help">{!view.own ? t('inProject', { branch: view.checkedOut ?? t('noBranch') })
        : view.existing ? t('continues', { base: view.base!.name }) : t('startsNew', { base: view.base!.name, commit: view.base!.commit.slice(0, 7) })}
        {!view.own && view.existing && ` ${t('keepsFolder')}`}{running && ` ${t('nextRun')}`}</p>}
  </section>;
}

/** Next to a start button that the folder keeps locked: what is in the way and, where that helps, the way out. */
export function StartFolderNote({ language, workspace, heldBy, onOwnFolder }: { language: LanguagePreference; workspace: CardWorkspaceState; heldBy: string | null; onOwnFolder: () => void }) {
  const t = cardWorkspaceCopy(language);
  const { view, saving } = workspace;
  if (heldBy !== null) return <div className="start-folder"><p role="status">{t('folderHeld', { title: heldBy })}</p></div>;
  // Until the choice is saved the start stays locked, and a second click would change nothing.
  return <div className="start-folder">
    <p role="status">{t('folderShared')}{view?.repository && ` ${t('folderAside')}`}{view?.repository && !view.existing && ` ${t('folderMisses')}`}</p>
    {view?.repository && <button className="secondary-button" type="button" disabled={Boolean(saving)} onClick={onOwnFolder}>{t('useOwn')}</button>}
  </div>;
}

/** In the move dialog of a column that starts an agent. Only a choice of the card itself needs a word here. */
export function WorkspaceMoveHint({ language, snapshot, card }: { language: LanguagePreference; snapshot: ProjectSnapshot; card: Card }) {
  const folder = snapshot.cardWorkspaces?.[card.id]?.folder;
  return folder ? <p className="field-help">{cardWorkspaceCopy(language)(folder === 'own' ? 'moveOwn' : 'moveProject')}</p> : null;
}

/** Which cards of a workflow work in their own folder although the step does not ask for one. */
export function FlowWorkspaces({ language, snapshot, workflow }: { language: LanguagePreference; snapshot: ProjectSnapshot; workflow: Workflow }) {
  if (workflow.state === 'done' || workflow.state === 'cancelled') return null;
  const steps = workflow.steps.flatMap((step, index) => index >= workflow.currentStep && !step.useWorktree && stepUsesOwnFolder(step, workflow.plan, 'own') ? [index + 1] : []);
  const cards = snapshot.cards.filter(card => workflow.cardIds.includes(card.id) && snapshot.cardWorkspaces?.[card.id]?.folder === 'own');
  if (!steps.length || !cards.length) return null;
  return <p className="field-help card-workspace-flow">{cardWorkspaceCopy(language)('flowOwn', { steps: steps.join(', ') })}: {cards.map(card => card.title).join(', ')}</p>;
}
