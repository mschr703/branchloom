import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { TeamAgentSetup } from '../../shared/team-agent-setup';
import type { TeamCorrection, TeamResultLook, TeamResultTarget } from '../../shared/team-result-adoption';
import { reviewBaseMessages } from '../../shared/team-review-base';
import { teamTerminalMessages } from '../../shared/team-terminal';
import { reviewBaseMessage } from '../review-base-message';
import { failureText } from '../failure-text';
import { phraseBook } from '../phrase-book';
import { jointMessages } from './joint-message-language';
import { useUiLanguage } from '../ui-language';
import { teamPeopleText } from './team-people-language';
import { correctionObstacle, missingTeamAccess, useTeamResultText } from './team-result-language';

const explanation = phraseBook({}, jointMessages);
type Props = { active: boolean; target: TeamResultTarget; correction: TeamCorrection; offline: boolean; onOpenTeam?: () => void; focusOnReady?: boolean };
type Step = 'checking' | 'folder' | 'different' | 'stale' | 'access' | 'current' | 'ready' | 'confirm' | 'switching' | 'prepare' | 'retry';

/** Both the viewed files and the approval have to describe the same version. */
export function showsCorrection(look: TeamResultLook, expected: TeamCorrection) {
  return look.from === expected.baseCommit && look.head?.commit === expected.headCommit &&
    look.correction?.baseCommit === expected.baseCommit && look.correction.headCommit === expected.headCommit &&
    look.correction.expectedRevision === expected.expectedRevision;
}

/** Finish the handoff before the next click. Moving to Cancel or another field
 * while a button is locked explicitly overrides the earlier focus request. */
export function useResultFocus(active: boolean, waiting: boolean, initial = false) {
  const bar = useRef<HTMLDivElement>(null);
  const origin = useRef<Element | null | undefined>(initial ? null : undefined);
  const requestFocus = () => { origin.current = document.activeElement; };
  useLayoutEffect(() => {
    if (!active) { origin.current = undefined; return; }
    if (waiting || origin.current === undefined) return;
    const from = origin.current, focused = document.activeElement;
    origin.current = undefined;
    if (focused && focused !== document.body && (focused !== from || !bar.current?.contains(focused))) return;
    (bar.current?.querySelector<HTMLElement>('input[type="radio"]:not(:disabled),button:not(:disabled)') ?? bar.current)?.focus({ preventScroll: true });
  });
  return { bar, requestFocus };
}

/** The team already accepted this version. Choosing it on this device is a separate, optional action. */
export function TeamCorrectionCheckout({ target, correction, offline, active, onOpenTeam, focusOnReady }: Props) {
  const t = useTeamResultText(), language = useUiLanguage(), labels = teamPeopleText[language];
  const { workspaceId, projectId, expectedMemberId: memberId } = target;
  const { baseCommit, headCommit, expectedRevision } = correction;
  const revision = expectedRevision + 1;
  const [step, setStep] = useState<Step>('checking');
  const [original, setOriginal] = useState<{ path: string; head: string }>();
  const [activePath, setActivePath] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const [canSwitch, setCanSwitch] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef(false);
  const busy = step === 'checking' || step === 'switching';
  const { bar, requestFocus } = useResultFocus(active && !offline, busy || (step === 'confirm' && !canSwitch), focusOnReady);
  useEffect(() => {
    setCanSwitch(false);
    if (step !== 'confirm') return;
    const timer = window.setTimeout(() => setCanSwitch(true), 400);
    return () => window.clearTimeout(timer);
  }, [step]);
  const obstacle = (error: unknown) => {
    const reason = correctionObstacle(failureText(error));
    if (!reason) return false;
    setOriginal(undefined); setMessage(t(reason.text));
    setStep(reason.team ? 'access' : 'stale');
    return true;
  };
  function selected(path: string) {
    setOriginal(undefined); setActivePath(path); setStep('current');
  }
  const inspect = (setup: TeamAgentSetup) => {
    setOriginal(undefined);
    if (!memberId || !setup.canManage) { setMessage(t('Es fehlt die Freigabe für diese Kopie. Lade den Teamstand neu.')); return setStep('access'); }
    if (!setup.corrected || setup.kind !== 'commit' || setup.repositoryRequired
      || setup.repositoryName || setup.commit !== headCommit || setup.revision !== revision)
      return setStep('stale');
    if (!setup.checkoutPath || !setup.localCommit) return setStep('folder');
    if (setup.localCommit === headCommit && setup.ready) return selected(setup.checkoutPath);
    if (setup.localCommit !== baseCommit) return setStep('different');
    setOriginal({ path: setup.checkoutPath, head: baseCommit });
    setStep(setup.correctionReady || setup.ready ? 'ready' : 'prepare');
  };
  useEffect(() => {
    let current = true;
    if (!active || offline) { setStep('checking'); return; }
    if (!memberId) { setMessage(t(missingTeamAccess)); setStep('access'); return; }
    setMessage(''); setStep('checking');
    void window.studio.teamAgentSetup({ workspaceId, projectId, expectedMemberId: memberId })
      .then(setup => { if (current) inspect(setup); })
      .catch(error => { if (current && !obstacle(error)) setStep('retry'); });
    return () => { current = false; };
  }, [workspaceId, projectId, memberId, baseCommit, headCommit, revision, refresh, offline, active]);
  useEffect(() => {
    if (!active || offline) return;
    const reread = () => { if (!pending.current) setRefresh(previous => previous + 1); };
    const visible = () => { if (document.visibilityState !== 'hidden') reread(); };
    window.addEventListener('branchloom:team-base-changed', reread);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('branchloom:team-base-changed', reread);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [active, offline]);
  async function confirm(prepare: boolean) {
    if (!active || !memberId || !original || busy || pending.current || offline || (!prepare && !canSwitch)) return;
    pending.current = true; requestFocus();
    setMessage(''); setStep('switching');
    try {
      if (prepare) {
        const updated = await window.studio.openTeamResult(target);
        if (updated.adopted !== true || !updated.correction || !showsCorrection(updated, correction))
          return setStep('stale');
        const result = await window.studio.adoptTeamResult({ ...target, token: updated.token, prepareOnly: true, correction: updated.correction, confirm: true });
        if (!result.told || result.revision !== revision || result.commit !== headCommit) return setStep('stale');
        setRefresh(previous => previous + 1);
      } else {
        const result = await window.studio.useLocalReviewBase({ workspaceId, projectId, memberId, commit: headCommit,
          expectedRevision: revision, confirmed: true, expectedCheckout: original });
        if (!result.canManage) { obstacle(reviewBaseMessages.denied); return; }
        if (result.kind !== 'commit' || result.repositoryRequired || result.repositoryName ||
          !result.corrected || !result.ready || !result.checkoutPath || result.checkoutPath === original.path
          || result.commit !== headCommit || result.localCommit !== headCommit || result.revision !== revision)
          return setStep('retry');
        selected(result.checkoutPath);
        window.dispatchEvent(new Event('branchloom:team-base-changed'));
      }
    } catch (error) {
      if (obstacle(error)) return;
      const problem = reviewBaseMessage(error);
      const terminal = failureText(error) === teamTerminalMessages.active;
      if (terminal || problem === reviewBaseMessages.active) {
        setMessage(terminal ? labels.waitTerminal : explanation.message(language, problem));
        setStep('retry');
      } else if (!prepare && problem === reviewBaseMessages.missing) {
        setStep('prepare');
      } else {
        setStep('retry');
      }
    } finally { pending.current = false; }
  }
  const go = (next: Step) => { requestFocus(); setMessage(''); setStep(next); };
  const again = () => { go('checking'); setRefresh(previous => previous + 1); };
  const action = step === 'ready' ? t('In einer neuen Kopie weiterarbeiten') : step === 'confirm'
    ? t('Kopie prüfen und wechseln') : step === 'prepare' ? t('Kopie erneut vorbereiten') : t('Teamstand neu laden');
  const path = offline ? undefined : step === 'current' ? activePath
    : step === 'ready' || step === 'confirm' || step === 'prepare' ? original?.path : undefined;
  const folder = path?.split(/[\\/]/).filter(Boolean).at(-1);
  const note = offline || step === 'retry' ? t('Lade den Teamstand neu, um diese Kopie zu prüfen.')
    : step === 'folder' ? t('Hier fehlt der Projektordner. Wähle unter „Team“ die Kopie mit der Korrektur.')
    : step === 'different' ? t('Dein Ordner hat einen anderen Stand. Wähle unter „Team“ die passende Kopie. Deine Dateien bleiben erhalten.')
    : busy ? t('Branchloom prüft die Kopie auf diesem Gerät …') : step === 'stale'
    ? t('Der Teamstand hat sich geändert. Öffne das aktuelle Ergebnis.') : step === 'current'
    ? <>{t('Diese Kopie ist auf deinem Gerät aktiv.')} <bdi>{folder}</bdi></> : t('„{0}“ bleibt mit allen eigenen Änderungen erhalten. Es startet kein Agent.', folder ?? '');
  const newer = step === 'stale' && !!onOpenTeam;
  const confirmed = !offline && !busy && step !== 'retry' && step !== 'stale' && step !== 'access';
  return <div className="adoption-bar" ref={bar} role="group" tabIndex={-1} aria-busy={busy && !offline}
    aria-label={confirmed ? t('Teamstand {0} ist freigegeben.', String(revision)) : t('Korrektur für dein Team prüfen')}
    onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); }}>
    <p role={message ? 'alert' : 'status'}>{confirmed &&
      <span className="adoption-done"><Check size={16} aria-hidden />
        {t('Teamstand {0} ist freigegeben.', String(revision))}</span>}<small title={path}>{message || note}</small></p>
    {active && !offline && !busy && step !== 'current' && <span className="adoption-buttons">
      {(step === 'folder' || step === 'different' || step === 'access' || newer) && onOpenTeam &&
        <button type="button" className={newer ? 'primary-button' : 'secondary-button'} onClick={onOpenTeam}>{labels.openTeam}</button>}
      <button type="button" className={newer ? 'secondary-button' : 'primary-button'} disabled={step === 'confirm' && !canSwitch} onClick={event => {
        if (event.detail > 1) return;
        if (step === 'ready') go('confirm');
        else if (step === 'retry' || step === 'stale' || step === 'folder' || step === 'different' || step === 'access') again();
        else void confirm(step === 'prepare');
      }}>{action}</button>
      {step === 'confirm' && <button type="button" className="text-button" onClick={() => go('ready')}>{labels.cancel}</button>}
      {step === 'prepare' && <button type="button" className="text-button" onClick={again}>{t('Teamstand neu laden')}</button>}
    </span>}
  </div>;
}
