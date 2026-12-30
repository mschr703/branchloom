import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CorrectionRecovery, TeamAgentScope, TeamAgentSetup } from '../../shared/team-agent-setup';
import { validBaseCommit } from '../../shared/team-card-base';
import { reviewBaseMessages } from '../../shared/team-review-base';
import { teamTerminalMessages } from '../../shared/team-terminal';
import { failureText } from '../failure-text';
import { phraseBook } from '../phrase-book';
import { reviewBaseMessage } from '../review-base-message';
import { useUiLanguage } from '../ui-language';
import { ChangelogRevision } from './ChangelogInspector';
import { jointMessages } from './joint-message-language';
import { teamPeopleText } from './team-people-language';
import { useTeamCopyText } from './team-copy-language';
import { correctionObstacle, useTeamResultText } from './team-result-language';
import { useResultFocus } from './TeamCorrectionCheckout';

const messages = phraseBook({}, jointMessages);
type Preview = Extract<CorrectionRecovery, { step: 'review' }>;

function correctedVersion(setup: TeamAgentSetup) {
  const { commit, revision, incomingCorrection: incoming } = setup;
  // A grant belongs to a named member. Never substitute an owner receipt for a missing grant.
  if (setup.canManage && incoming) return;
  if (!setup.canManage && (setup.correctionSource ||
      typeof incoming?.grantId !== 'string' || !incoming.grantId.trim())) return;
  const source = setup.canManage ? setup.correctionSource : incoming;
  if (setup.kind !== 'commit' || !setup.corrected || setup.repositoryRequired || setup.repositoryName ||
      !source?.cardId || !source.runId || !source.transferId || !Number.isSafeInteger(revision) || revision < 1 ||
      !validBaseCommit(commit) || !validBaseCommit(source.baseCommit) || commit === source.baseCommit) return;
  const { cardId, runId, transferId, baseCommit } = source;
  return { cardId, runId, transferId, baseCommit, commit, revision, grantId: incoming?.grantId };
}

export function copyOffer(setup: TeamAgentSetup) {
  if (typeof window.studio.manageOwnerCopy !== 'function' || !setup.canManage || setup.correctionSource?.canOffer !== true) return;
  const source = correctedVersion(setup);
  if (source) return { transferId: source.transferId, commit: source.commit, expectedRevision: source.revision };
}

export function recoveryTarget(setup: TeamAgentSetup) {
  if (typeof window.studio.recoverTeamCorrection !== 'function' || setup.ready !== false) return;
  const source = correctedVersion(setup);
  if (source) return { ...source, previousPath: setup.checkoutPath, previousCommit: setup.localCommit,
    pickPrevious: !setup.checkoutPath || setup.localCommit !== source.baseCommit };
}

type Props = {
  scope: Required<TeamAgentScope>;
  target: NonNullable<ReturnType<typeof recoveryTarget>>;
  onSelected: (next: TeamAgentSetup) => void;
  onReload: () => void;
  onChooseFolder: () => void;
  children: ReactNode;
  ownerControls: ReactNode;
  preparedPanel: ReactNode;
  missingFromFolder?: boolean;
};

// Only the original folder name and relative file names belong in the review.
const nameOnly = (value: string) => typeof value === 'string' && value.trim() !== '' &&
  value !== '.' && value !== '..' && !/[\\/:\u0000-\u001f]/u.test(value);

function validPreview(view: Preview, target: Props['target']) {
  return view.revision === target.revision && view.baseCommit === target.baseCommit && view.commit === target.commit
    && (view.sourceHead === undefined || (!!target.grantId && target.pickPrevious && validBaseCommit(view.sourceHead)
      && view.sourceHead !== view.baseCommit && view.sourceHead !== view.commit))
    && typeof view.choiceId === 'string' && !!view.choiceId.trim() && nameOnly(view.sourceName)
    && Number.isSafeInteger(view.fileCount) && view.fileCount > 0 && Array.isArray(view.files)
    && view.files.length === Math.min(8, view.fileCount) && new Set(view.files).size === view.files.length
    && view.files.every(file => typeof file === 'string' && file.split(/[\\/]/u).every(nameOnly));
}

/** The owner or a named recipient can rebuild a separate local copy from an earlier version. Only a
 * second click can select it. No path or local choice is sent to the team. */
export function TeamCorrectionRecovery({ scope, target, onSelected, onReload, onChooseFolder, children, ownerControls, preparedPanel, missingFromFolder }: Props) {
  const language = useUiLanguage(), t = teamPeopleText[language], resultText = useTeamResultText();
  const copy = useTeamCopyText();
  const [preview, show] = useState<Preview>();
  const [error, fail] = useState<{ text: string; missingSource: boolean }>();
  const [busy, setBusy] = useState(false);
  const [canUse, setCanUse] = useState(false);
  const pending = useRef(false), mounted = useRef(false);
  const { bar, requestFocus } = useResultFocus(true, busy || (!!preview && !canUse), missingFromFolder);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!preview) return;
    const timer = window.setTimeout(() => setCanUse(true), 400);
    return () => window.clearTimeout(timer);
  }, [preview]);

  function cancel() {
    if (pending.current) return;
    requestFocus(); setCanUse(false); show(undefined);
  }

  async function recover() {
    if (!mounted.current || pending.current || (preview && !canUse)) return;
    pending.current = true;
    requestFocus(); setBusy(true); setCanUse(false); show(undefined);
    const { transferId, grantId, commit, revision, pickPrevious } = target;
    const base = { ...scope, transferId, commit, expectedRevision: revision, ...(grantId && { grantId }) };
    try {
      const result = await window.studio.recoverTeamCorrection(preview
        ? { ...base, action: 'use', choiceId: preview.choiceId, confirmed: true }
        : { ...base, action: 'prepare', pickPrevious });
      if (!mounted.current || (!preview && result === null)) return;
      if (preview && result === null) throw Error(reviewBaseMessages.unconfirmed);
      if (!preview && result?.step === 'review' && validPreview(result, target)) return show(result);
      const next = preview && result?.step === 'active' ? result.setup : null;
      if (next && (grantId ? next.canManage !== false || next.correctionSource ||
          (next.incomingCorrection && next.incomingCorrection.grantId !== grantId)
        : !next.canManage || next.incomingCorrection)) throw Error(reviewBaseMessages.denied);
      // A member who has switched may no longer need a download grant in the fresh setup.
      const source = next?.incomingCorrection ?? next?.correctionSource;
      if (!next || next.kind !== 'commit' || !next.ready || !next.corrected || next.checkoutPath === target.previousPath ||
          next.repositoryRequired || next.repositoryName || !next.checkoutPath || next.revision !== revision ||
          next.commit !== commit || next.localCommit !== commit || (source && (
            source.transferId !== transferId || source.baseCommit !== target.baseCommit ||
            source.runId !== target.runId || source.cardId !== target.cardId)))
        throw Error(reviewBaseMessages.changed);
      onSelected(next);
    } catch (reason) {
      if (!mounted.current) return;
      const text = failureText(reason), blocked = correctionObstacle(text);
      const safe = reviewBaseMessage(reason, preview ? reviewBaseMessages.unconfirmed : '');
      const missingSource = !preview && pickPrevious && !blocked && safe === reviewBaseMessages.missing;
      const message = blocked ? resultText(blocked.text) : text === teamTerminalMessages.active ? t.waitTerminal
        : missingSource ? t.previousUnavailable : safe ? messages.message(language, safe) : t.recoveryFailed;
      const denied = grantId && text === reviewBaseMessages.denied;
      fail({ text: denied ? message + ' ' + copy('Bitte den Owner, die Freigabe zu prüfen. Bereits heruntergeladene Kopien bleiben erhalten.') : message, missingSource });
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const start = !preview && !busy && !error;
  // Preparing this very copy makes it available to the regular picker. Keep
  // its file review mounted until cancellation or a confirmed switch.
  if (start && preparedPanel) return <>{preparedPanel}</>;
  return <section className="team-agent-setup" data-compact="false" aria-label={t.sharedVersion} aria-busy={busy}
    onKeyDown={event => {
      if (event.repeat && event.key === 'Enter') event.preventDefault();
      if (preview && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); }
    }}>
    <div className="team-agent-summary">
      <h3>{t.sharedVersion}</h3>
      {start && missingFromFolder && <p role="alert">{copy('Teamstand {0} ist in diesem Ordner gerade nicht verfügbar.', target.revision - 1)}</p>}
      {start && !missingFromFolder && target.grantId && <p>{copy('Der Owner hat Teamstand {0} für dich freigegeben. Zur Prüfung lädt Branchloom die Änderungen in eine getrennte Kopie.', target.revision)}</p>}
      {busy ? <p role="status">{t.checkingVersion}</p> : error ? <p className="inline-error" role="alert">{error.text}</p>
        : preview ? <>
          <p role="status"><strong>{t.recoveryVersion} {preview.revision}</strong> · {t.recoverySource} <bdi>{preview.sourceName}</bdi></p>
          {preview.sourceHead && <div className="team-agent-commit">{copy('Im Quellordner geöffnet')}{' '}
            <code title={preview.sourceHead}>{preview.sourceHead.slice(0, 12)}</code></div>}
          <div className="team-agent-commit">{t.recoveryBase} <code title={preview.baseCommit}>{preview.baseCommit.slice(0, 12)}</code>
            → <code title={preview.commit}>{preview.commit.slice(0, 12)}</code></div>
          <details open><summary>{t.recoveryFiles} · {preview.files.length}/{preview.fileCount}</summary>
            <ul>{preview.files.map(file => <li key={file}><bdi>{file}</bdi></li>)}</ul>
          </details>
          <p>{t.recoveryHint}</p>
        </> : target.pickPrevious ? <p>{target.grantId
          ? copy('Wähle einen Git-Ordner, der den vorherigen Teamstand enthält. Ein anderer Stand darf geöffnet bleiben. Der Ordner bleibt unverändert.')
          : t.previousHint}</p> : <>
          {!target.grantId && <p>{t.inspectHint}</p>}
          <div className="team-agent-commit">{t.teamCommit}<ChangelogRevision hash={target.commit} /></div>
        </>}
      {target.pickPrevious && (start || error?.missingSource) && <>
        <div className="team-agent-commit">{t.recoverySource} · {t.recoveryVersion} {target.revision - 1}{' '}
          <code title={target.baseCommit}>{target.baseCommit.slice(0, 12)}</code></div>
        <p>{target.grantId ? copy('Eine getrennte Kopie von Teamstand {0} reicht. Mit „{1}“ nutzt du sie nur als Quelle. Du musst sie in Branchloom nicht aktivieren.', target.revision - 1, t.choosePrevious) : t.previousExact}</p>
        <div className="team-agent-commit">{t.recoveryTarget} · {t.recoveryVersion} {target.revision}<ChangelogRevision hash={target.commit} /></div>
        <p>{t.currentCopyInstead}</p>
      </>}
    </div>
    <div className="team-agent-options" ref={bar}>
      {error ? <>
        <button type="button" className="secondary-button" onClick={onReload}>{t.retry}</button>
        {error.missingSource && <button type="button" className="text-button" onClick={onChooseFolder}>{t.chooseFolder}</button>}
      </>
        : !busy && <>
          <button type="button" className="primary-button" disabled={!!preview && !canUse}
            onClick={event => { if (event.detail <= 1) void recover(); }}>
            {preview ? t.useCopy : target.pickPrevious ? t.choosePrevious : t.inspectCorrection}
          </button>
          {preview ? <button type="button" className="text-button" onClick={cancel}>{t.cancel}</button> : children}
        </>}
    </div>
    {start && ownerControls}
  </section>;
}
