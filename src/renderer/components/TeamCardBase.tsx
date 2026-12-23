import { Pin } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { GitBranch } from '../../shared/git-defaults';
import { teamBranchName, validTeamBranch, type TeamBaseBranches, type TeamBaseSetting } from '../../shared/team-card-base';
import type { LanguagePreference } from '../language';
import { teamFailure } from '../team-failure';
import { useCardChoice } from '../use-card-choice';
import { cardAgentCopy } from './card-agent-language';
import { cardWorkspaceCopy } from './card-workspace-language';
import { cardFieldLabels } from './team-card-fields-language';
import './card-workspace.css';

// One text per choice, so that an unsent one can be compared with what the team has saved meanwhile.
export const packedBase = (base: TeamBaseSetting | null | undefined): string | null => base ? JSON.stringify([base.branch, base.commit]) : null;
function unpackedBase(value: string | null): TeamBaseSetting | null {
  if (!value) return null;
  const [branch, commit] = JSON.parse(value) as [string, string];
  return { branch, commit };
}
export const packedBranch = (item: GitBranch): string => packedBase({ branch: teamBranchName(item.ref), commit: item.commit })!;
export const shortCommit = (commit: string): string => commit.slice(0, 7);

/** Two names for the same commit of the same branch are one choice. The fixed base stands in front of them. */
export function baseOptions(base: TeamBaseSetting | null, branches: readonly GitBranch[]): { value: string; label: string; ref: string | null }[] {
  const options = base ? [{ value: packedBase(base)!, label: `${base.branch} · ${shortCommit(base.commit)}`, ref: null as string | null }] : [];
  for (const item of branches) {
    const value = packedBranch(item);
    if (validTeamBranch(teamBranchName(item.ref)) && !options.some(known => known.value === value))
      options.push({ value, label: `${item.name} · ${shortCommit(item.commit)}`, ref: item.ref });
  }
  return options;
}

/** The base of a team card. Choosing one saves nothing, because it applies to everybody. */
export function TeamBaseFields({ language, base, byName, moved, standard, branches, value, pending, busy, disabled, saveLabel, onChoose, onSave, children }: {
  language: LanguagePreference; base: TeamBaseSetting | null; byName: string | null | undefined;
  /** The branch of the fixed base went on. */
  moved: GitBranch | null;
  /** What applies without a choice of the card. */
  standard: string; branches: readonly GitBranch[]; value: string | null; pending: boolean; busy: boolean; disabled?: boolean; saveLabel?: string;
  onChoose: (value: string | null) => void; onSave: () => void; children?: ReactNode;
}) {
  const t = cardWorkspaceCopy(language);
  return <>
    <label className="field-label">{t('base')}<select aria-label={t('base')} value={value ?? ''} disabled={disabled} onChange={event => onChoose(event.currentTarget.value || null)}>
      <option value="">{standard}</option>
      {baseOptions(base, branches).map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
    </select></label>
    {pending ? <>
      <p className="field-help">{t('teamHint')}</p>
      <button type="button" className="secondary-button small" disabled={busy} onClick={onSave}>{saveLabel ?? t('teamSave')}</button>
    </> : <>
      {base && <p className="field-help">{byName && cardAgentCopy(language)('fixedBy', { name: byName })} {t('teamRuns', { base: base.branch, commit: shortCommit(base.commit) })}</p>}
      {base && moved && !disabled && <p className="field-help">{t('teamMoved', { base: base.branch, commit: shortCommit(moved.commit) })}{' '}
        <button type="button" className="text-button" onClick={() => onChoose(packedBranch(moved))}>{t('takeCommit')}</button></p>}
    </>}
    {children}
  </>;
}

type Card = Pick<CollaborativeTeamBoard['cards'][number], 'id' | 'revision' | 'base'>;

/** What the project folder of this person offers. Null until it answered, false when it could not be read. */
function useBaseBranches(scope: { workspaceId: string; projectId: string; expectedMemberId: string }, base: TeamBaseSetting | null, checkout: string | null) {
  const { workspaceId, projectId, expectedMemberId } = scope, branch = base?.branch, commit = base?.commit;
  const [offer, setOffer] = useState<TeamBaseBranches | false | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    setOffer(null);
    if (checkout) window.studio.teamBaseBranches({ workspaceId, projectId, expectedMemberId, base: branch && commit ? { branch, commit } : undefined }).then(
      value => { if (current) setOffer(value); }, () => { if (current) setOffer(false); });
    return () => { current = false; };
  }, [workspaceId, projectId, expectedMemberId, branch, commit, checkout, round]);
  return { offer, again: () => setRound(value => value + 1) };
}

/** Where runs of this card start, for everybody in the team. Branches come from the project folder of this device. */
export function TeamCardBaseControl({ language, workspaceId, projectId, expectedMemberId, card, members, checkout, canManageTask, repositoryBases, onReload, onSaved }: {
  language: LanguagePreference; workspaceId: string; projectId: string; expectedMemberId: string;
  card: Card; members: Pick<TeamProjectMember, 'id' | 'displayName'>[] | null; checkout: string | null;
  canManageTask: boolean; repositoryBases?: boolean; onReload: () => Promise<void>; onSaved?: () => void;
}) {
  const t = cardWorkspaceCopy(language), field = cardFieldLabels(language), base = card.base ?? null;
  const { offer, again } = useBaseBranches({ workspaceId, projectId, expectedMemberId }, base, checkout);
  const draft = useCardChoice({ cardId: card.id, revision: card.revision, current: packedBase(base), reload: onReload, onSaved,
    send: (value, request) => window.studio.setTeamCardBase({ workspaceId, projectId, cardId: card.id, expectedMemberId, base: unpackedBase(value), ...request }) });
  const branches = offer && !repositoryBases ? offer.branches : [];
  const byName = card.base && members?.find(item => item.id === card.base!.by)?.displayName;
  if (!base && repositoryBases) return null;
  return <section className="team-card-assignee card-workspace" aria-label={t('title')}>
    {canManageTask && (base || branches.length > 0 || draft.pending)
      ? <TeamBaseFields language={language} base={base} byName={byName} moved={(!repositoryBases && offer && offer.moved) || null} standard={t('teamStandard')} branches={branches} value={draft.value}
        pending={draft.pending} busy={draft.busy} disabled={draft.busy} saveLabel={draft.busy ? field('saving') : draft.uncertain ? field('resend') : undefined}
        onChoose={draft.choose} onSave={() => void draft.apply()} />
      : <><dl className="team-card-fact"><dt>{t('base')}</dt><dd>{base
        ? <><Pin size={14} aria-hidden="true" />{base.branch} · {shortCommit(base.commit)}</> : t('teamStandard')}</dd></dl>
        {base && <p className="field-help">{byName && cardAgentCopy(language)('fixedBy', { name: byName })} {t('teamRuns', { base: base.branch, commit: shortCommit(base.commit) })}</p>}</>}
    {base && offer && offer.known === false && <p className="inline-error" role="alert">{t('teamMissing', { base: base.branch, commit: shortCommit(base.commit) })}</p>}
    {offer === false && canManageTask && <p className="inline-error" role="alert">{t('teamUnread')}{' '}
      <button type="button" className="text-button" onClick={again}>{t('again')}</button></p>}
    {draft.problem && <p className="inline-error" role="alert">{teamFailure(draft.problem, language)}{' '}
      <button type="button" className="text-button" onClick={() => void draft.refresh()}>{field('reload')}</button></p>}
  </section>;
}
