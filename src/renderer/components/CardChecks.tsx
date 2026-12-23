import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, Eye, Image, LockKeyhole, RefreshCw, ShieldCheck, Square, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { AgentPreset, Card, CardQaReport } from '../../shared/types';
import { visualCheckErrors } from '../../shared/card-checks';
import type { CardProofCheck, VisualCheckPreview, VisualCheckSource } from '../../shared/card-checks';
import { specialistLabels, type SpecialistRole } from '../../shared/card-specialists';
import { CardSpecialists, useCardSpecialists } from './CardSpecialists';
import { useUiLanguage } from '../ui-language';
import { roleCopy } from './role-copy';
import { notifyInboxChanged } from '../decision-navigation';
import { CardDisclosurePanel } from './CardDisclosurePanel';
import { DesignReviewNotices } from './DesignReviewNotices';
import { DesignQuestionDelivery } from './DesignQuestionDelivery';
import { AgentIdentity, agentOptionLabel } from './AgentIdentity';
import { useCheckText } from './check-phrases-language';
import './card-checks.css';

type Mode = 'proof' | 'design' | 'disclosure' | 'specialists';
/** Without an id the dialog begins with the latest capture. */
type CheckRequest = { mode: 'design' | 'disclosure'; id?: string; token: number };
type Props = {
  card: Card;
  agents: AgentPreset[];
  agentId: string;
  paused: boolean;
  focusReportId?: string;
  focusDesignReview?: { id: string; token: number } | null;
  focusDisclosureReview?: { id: string; token: number } | null;
  hasPrompt?: boolean;
  onDraft: (question: string, agentId: string) => void;
  onOpenQa: () => void;
  onOpenTests?: () => void;
};
const labels = { missing: 'Nachweis fehlt', stale: 'Stand prüfen', failed: 'Fehler gemeldet', documented: 'Nachweise verknüpft' } as const;
const short = { dateStyle: 'short', timeStyle: 'short' } as const;
const idFor = (id: string) => 'branchloom:card-proof:v1:' + id;
function automatic(projectId: string) {
  try { return localStorage.getItem(idFor(projectId)) === 'on'; } catch { return false; }
}

export const hasCardChecks = () => typeof window !== 'undefined' && typeof window.studio?.cardProofReview === 'function';

/** Only a local, read-only inventory may refresh by itself. Image transfer always needs a separate click. */
export function CardChecks(props: Props) {
  const t = useCheckText();
  const { card } = props;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    // Removing a modal from the drawer can otherwise leave keyboard focus on the document.
    if (wasOpen.current && !open && document.activeElement === document.body) (opener.current ?? trigger.current)?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);
  const [request, setRequest] = useState<CheckRequest | null>(null);
  const requested = props.focusDisclosureReview ?? props.focusDesignReview;
  const requestMode = props.focusDisclosureReview ? 'disclosure' : 'design';
  const requestId = requested?.id;
  const requestToken = requested?.token;
  useEffect(() => {
    if (!requestId || requestToken === undefined) return;
    setRequest({ mode: requestMode, id: requestId, token: requestToken });
    opener.current = null;
    setOpen(true);
  }, [requestMode, requestId, requestToken]);
  const [auto, setAuto] = useState(() => automatic(card.projectId));
  const [proof, setProof] = useState<CardProofCheck>();
  const [problem, setProblem] = useState('');
  const [generation, setGeneration] = useState(0);
  const specialists = useCardSpecialists(card, props.paused);
  useEffect(() => {
    if ((!auto || props.paused) && !open) return;
    let live = true;
    let pending = false;
    const read = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const next = await window.studio.cardProofReview(card.id);
        if (live) { setProof(current => current?.fingerprint === next.fingerprint ? current : next); setProblem(''); }
      } catch {
        if (live) { setProof(undefined); setProblem(t('Belege konnten nicht geladen werden.')); }
      } finally { pending = false; }
    };
    void read();
    const timer = auto && !props.paused ? setInterval(read, 8_000) : undefined;
    document.addEventListener('visibilitychange', read);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', read); };
  }, [auto, open, props.paused, card.id, card.updatedAt, generation]);

  function setAutomatic(value: boolean) {
    try {
      localStorage.setItem(idFor(card.projectId), value ? 'on' : 'off');
      setAuto(value); setProblem('');
    } catch { setProblem(t('Diese Einstellung konnte nicht gespeichert werden.')); }
  }
  function show(button: HTMLButtonElement, next: CheckRequest | null) {
    opener.current = button;
    setRequest(next); setProof(undefined); setProblem(''); setOpen(true);
  }
  return <div className="card-check-links">
    <button ref={trigger} type="button" className="text-button card-check-trigger" onClick={event => show(event.currentTarget, null)}
      aria-haspopup="dialog" title={t('Zweitmeinung und Fachprüfung für dieses Projekt')}>
      <ShieldCheck size={16} aria-hidden="true" />
      {specialists.available ? t('Fachprüfung') : auto && proof ? t(labels[proof.state]) : t('Zweitmeinung')}
      {specialists.pending > 0 ? <span>· {t('{0} offen', specialists.pending)}</span>
        : specialists.available && auto && proof && !specialists.preview?.roles.includes('qa') && <span>· {t(labels[proof.state])}</span>}
    </button>
    <button type="button" className="text-button card-check-trigger" aria-haspopup="dialog"
      onClick={event => show(event.currentTarget, { mode: 'design', token: Date.now() })}>
      <Image size={16} aria-hidden="true" />{t('Bildprüfung')}</button>
    {open && <CheckDialog key={request ? request.mode + ':' + request.id + ':' + request.token : 'normal'} {...props} request={request}
      auto={auto} proof={proof} problem={problem} specialists={specialists}
      onDismiss={() => setOpen(false)} onRefresh={() => setGeneration(i => i + 1)} onAuto={setAutomatic} />}
  </div>;
}

function ImagePreview({ image }: { image: string }) {
  const t = useCheckText();
  const [zoomed, setZoomed] = useState(false);
  const label = zoomed ? t('Ganzes Bild anzeigen') : t('Bild vergrößern');
  return <div className="card-check-image">
    <div className="card-check-image-scroll" tabIndex={zoomed ? 0 : undefined}
      role="region" aria-label={t('Gespeicherte Aufnahme')} data-zoomed={zoomed}>
      <img className="card-check-preview" src={image} alt={t('Gespeicherte Browser-Aufnahme der ausgewählten Karte')} />
    </div>
    <button type="button" className="icon-button" aria-label={label} title={label} onClick={() => setZoomed(value => !value)}>
      {zoomed ? <ZoomOut size={18} aria-hidden="true" /> : <ZoomIn size={18} aria-hidden="true" />}
    </button>
  </div>;
}

type DialogProps = Props & { auto: boolean; proof?: CardProofCheck; problem: string; request: CheckRequest | null;
  specialists: ReturnType<typeof useCardSpecialists>;
  onDismiss: () => void; onRefresh: () => void; onAuto: (value: boolean) => void };

function CheckDialog({ card, agents, agentId, paused, focusReportId, request, hasPrompt, onDismiss, onDraft, onOpenQa, auto, onAuto,
  proof, problem, onRefresh, specialists, onOpenTests }: DialogProps) {
  const t = useCheckText();
  const role = roleCopy(useUiLanguage());
  const ref = useRef<HTMLDialogElement>(null);
  const running = useRef<VisualCheckSource | null>(null);
  const serial = useRef(0);
  const [mode, setMode] = useState<Mode>(request?.mode ?? (specialists.available ? 'specialists' : 'proof'));
  const [followUp, setFollowUp] = useState<{ role: SpecialistRole; fingerprint: string }>();
  const followUpField = useRef<HTMLSelectElement>(null);
  const focusDesignReview = request?.mode === 'design' ? request : null;
  const [captures, setCaptures] = useState<CardQaReport[]>([]);
  const [lastQaReport, setLastQaReport] = useState<CardQaReport>();
  const [reportId, setReportId] = useState(focusDesignReview?.id ?? '');
  const preferredReport = useRef(focusDesignReview?.id || focusReportId);
  const [preview, setPreview] = useState<VisualCheckPreview>();
  const [reviewerId, setReviewerId] = useState('');
  const [consent, setConsent] = useState('');
  const [loading, setLoading] = useState(false);
  const [working, setBusy] = useState(false);
  const busy = working || !!specialists.activity;
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [recipient, setRecipient] = useState<string | null>(null);
  const available = agents.filter(item => item.enabled);
  const reviewers = preview?.reviewers ?? [];
  const reviewer = reviewers.find(item => item.id === reviewerId);
  const authorization = reviewer?.approval;
  const linked = mode === 'design' && preview?.linkedAgentId;
  const defaultRecipient = hasPrompt && agentId ? agentId : linked || agentId;
  const target = available.find(item => item.id === (recipient ?? defaultRecipient));
  const finding = mode === 'specialists' && !paused && followUp?.fingerprint === specialists.preview?.fingerprint
    ? specialists.preview?.findings.find(item => item.role === followUp?.role) : undefined;
  const answer = mode === 'proof' ? proof : mode === 'specialists' ? finding : mode === 'design' ? preview?.result : null;
  const question = mode === 'design' && preview?.stale ? null : answer?.question;

  useEffect(() => {
    if (finding && followUp) {
      followUpField.current?.focus({ preventScroll: true });
      followUpField.current?.closest('.card-check-draft')?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [followUp]);

  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    if (focusDesignReview) void loadCapture();
    if (mode === 'specialists') void specialists.read();
    return () => {
      serial.current++;
      if (running.current) void window.studio.stopVisualCheck(running.current).catch(() => undefined);
      node.close();
    };
  }, []);

  function reset() {
    setFollowUp(undefined);
    setConsent(''); setReviewerId(''); setRecipient(null); setPreview(undefined); setError(''); setNotice('');
  }

  async function loadCapture(id?: string) {
    if (busy) return;
    const request = ++serial.current;
    reset(); setLoading(true);
    try {
      let selected = id;
      if (!id) {
        const reports = (await window.studio.cardQaReports(card.id)).filter(item =>
          item.cardId === card.id && item.projectId === card.projectId);
        if (request !== serial.current) return;
        // Keep the latest report even when its screenshot is missing. The chosen image may predate it.
        setLastQaReport(reports[0]);
        const list = reports.filter(item => item.screenshotAvailable);
        setCaptures(list);
        const preferred = preferredReport.current;
        if (preferred && list.length && !list.some(item => item.id === preferred)) {
          setReportId('');
          setError(t('Die gewählte Aufnahme fehlt in der Browser-QA. Wähle einen anderen Bericht mit Screenshot.'));
          return;
        }
        selected = list.length ? preferred || list[0]!.id : undefined;
      }
      if (selected) preferredReport.current = selected;
      setReportId(selected ?? '');
      if (!selected) return;
      const image = await window.studio.previewVisualCheck({ cardId: card.id, reportId: selected });
      if (request !== serial.current) return;
      setPreview(image);
      if (image.reviewers.length === 1) setReviewerId(image.reviewers[0]!.id);
    } catch { if (request === serial.current) setError(t('Die Browser-QA-Aufnahme ist nicht verfügbar. Lade die Liste neu.')); }
    finally { if (request === serial.current) setLoading(false); }
  }

  function switchMode(next: Mode, capture?: string) {
    if (busy || next === mode) return;
    setMode(next); reset();
    if (next === 'design') {
      if (capture) preferredReport.current = capture;
      void loadCapture();
    } else {
      serial.current++; setLoading(false);
      if (next === 'proof') onRefresh();
      if (next === 'specialists') void specialists.read();
    }
  }

  async function start() {
    if (busy || running.current || !reviewer || !authorization || consent !== authorization || paused ||
        !preview || preview.paused || preview.stale || preview.result || preview.attempts >= preview.limit) return;
    const request = ++serial.current;
    const source = { cardId: card.id, reportId };
    running.current = source;
    setError(''); setNotice(''); setBusy(true); setConsent('');
    try {
      const updated = await window.studio.startVisualCheck({ ...source, reviewerId, approval: authorization, confirmed: true, language: t.language });
      if (request === serial.current) setPreview(updated);
      if (updated.result) notifyInboxChanged();
    } catch (reason) {
      if (request !== serial.current) return;
      const message = reason instanceof Error ? reason.message : '';
      const known = Object.values(visualCheckErrors).find(text => message.endsWith(text));
      if (message.endsWith('Prüfung gestoppt.')) setNotice(t('Bildprüfung gestoppt. Der Versuch zählt zum Tageslimit.'));
      else setError(known ?? t('Keine neue Zweitmeinung gespeichert. Prüfe Aufnahme, Profil und Codex-Anmeldung.'));
      try {
        const fresh = await window.studio.previewVisualCheck(source);
        if (request === serial.current) setPreview(fresh);
      } catch { if (request === serial.current) setPreview(undefined); }
    } finally {
      running.current = null;
      if (request === serial.current) { setBusy(false); setStopping(false); }
    }
  }

  async function stop() {
    if (!running.current || stopping) return;
    setStopping(true);
    try { await window.studio.stopVisualCheck(running.current); }
    catch { setError(t('Stopp konnte nicht bestätigt werden.')); setStopping(false); }
  }

  async function draft() {
    if (!target || busy || !question || !answer) return;
    const request = ++serial.current;
    setBusy(true); setError('');
    try {
      if (mode === 'proof') {
        const fresh = await window.studio.cardProofReview(card.id);
        if (proof?.fingerprint !== fresh.fingerprint) { onRefresh(); throw new Error(); }
      } else if (mode === 'specialists') {
        const fresh = await window.studio.cardSpecialists(card.id);
        if (fresh.cardId !== card.id || fresh.projectId !== card.projectId || !finding || fresh.paused ||
            fresh.fingerprint !== followUp?.fingerprint || !fresh.findings.some(item =>
              item.role === finding.role && item.question === question && item.observation === answer.observation)) {
          setFollowUp(undefined); void specialists.read(); throw new Error();
        }
      } else {
        const fresh = await window.studio.previewVisualCheck({ cardId: card.id, reportId });
        if (fresh.stale || fresh.result?.finishedAt !== preview?.result?.finishedAt ||
            fresh.result?.question !== question || fresh.linkedAgentId !== preview?.linkedAgentId) throw new Error();
      }
      if (request !== serial.current) return;
      const source = mode === 'design' ? t('Designfrage zur Aufnahme #{0}', reportId.slice(0, 8))
        : finding ? `${t('Rückfrage')} · ${t.message(specialistLabels[finding.role])}` : t('Rückfrage zu den Nachweisen');
      onDismiss();
      onDraft(source + ` · ${t('Karte #{0}', card.id.slice(0, 6))}` + '\n' + t.message(answer.observation) + '\n' + t.message(question), target.id);
    } catch {
      if (request === serial.current) setError(t('Der Stand konnte nicht bestätigt werden. Bitte aktualisieren.'));
    } finally { if (request === serial.current) setBusy(false); }
  }

  return <dialog className="card-check-dialog" ref={ref} aria-labelledby="card-check-title"
    data-comparison={mode === 'design' && Boolean(question)}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); if (!busy) onDismiss(); }}>
    <header>
      <div><h2 id="card-check-title">{t('Zweitmeinung')}</h2><p>#{card.id.slice(0, 6)} · {card.title}</p></div>
      <button type="button" className="icon-button" disabled={busy} onClick={onDismiss} aria-label={t('Zweitmeinung schließen')}><X size={18} /></button>
    </header>
    <div className="card-check-tabs" role="group" aria-label={t('Prüfbereich')}>
      <button type="button" data-check="proof" aria-pressed={mode === 'proof'} disabled={busy} onClick={() => switchMode('proof')}>
        <ShieldCheck size={16} aria-hidden="true" />{t('Nachweise')}</button>
      <button type="button" data-check="design" aria-pressed={mode === 'design'} disabled={busy} onClick={() => switchMode('design')}>
        <Image size={16} aria-hidden="true" />{t('Bildprüfung')}</button>
      <button type="button" data-check="disclosure" aria-pressed={mode === 'disclosure'} disabled={busy} onClick={() => switchMode('disclosure')}>
        <LockKeyhole size={15} aria-hidden="true" />{t('Datenschutz')}</button>
      {specialists.available && <button type="button" data-check="specialists" aria-pressed={mode === 'specialists'} disabled={busy}
        onClick={() => switchMode('specialists')}>{t('Fachprüfung')}</button>}
      {mode !== 'disclosure' && <button className="icon-button" type="button" title={t('Aktualisieren')} aria-label={t('Prüfstand aktualisieren')}
        disabled={busy || loading} onClick={() => {
          setError('');
          if (mode === 'proof') onRefresh();
          else if (mode === 'specialists') void specialists.read();
          else void loadCapture();
        }}>
        <RefreshCw size={15} aria-hidden="true" /></button>}
    </div>

    {onOpenTests && (mode === 'specialists' || mode === 'proof') &&
      <button className="text-button" type="button" disabled={busy} onClick={() => { onDismiss(); onOpenTests(); }}>
        {role('user')} · {role('verifier')} <ArrowUpRight size={15} aria-hidden="true" /></button>}
    {mode === 'specialists' ? <CardSpecialists control={specialists} disabled={busy} paused={paused} questionRole={finding?.role}
      onQuestion={role => {
        if (finding?.role === role) setFollowUp(undefined);
        else if (specialists.preview) setFollowUp({ role, fingerprint: specialists.preview.fingerprint });
      }}
      onSource={item => {
        if (item.role === 'design' && !item.reportId) { onDismiss(); onOpenQa(); }
        else if (item.role === 'design') switchMode('design', item.reportId);
        else if (item.role === 'disclosure') switchMode('disclosure');
        else switchMode('proof');
      }} /> : mode === 'disclosure' ? <CardDisclosurePanel projectId={card.projectId} cardId={card.id} paused={paused}
      reviewId={request?.mode === 'disclosure' ? request.id : undefined} /> : mode === 'proof' ? <>
      {problem && <p role="alert" className="inline-error">{problem}</p>}
      {proof ? <div className="card-check-answer" role="status">
        <h3>{proof.state === 'documented' && <Check size={16} />} {t(labels[proof.state])}</h3>
        <p>{t.message(proof.observation)}</p></div> : !problem && <p role="status">{t('Nachweise werden geladen…')}</p>}
      <label className="card-check-option"><input type="checkbox" checked={auto} onChange={event => onAuto(event.currentTarget.checked)} />
        <span>{t('Beim Öffnen von Karten automatisch prüfen')}
          <small>{t('Gilt für dieses Projekt auf deinem Gerät. Vergleicht gespeicherte Abnahmekriterien, Browser-QA und Testberichte lokal. Keine Modellkosten oder Sicherheitsfreigabe.')}</small>
        </span>
      </label>
    </> : <>
      {loading && <p role="status">{t('Browser-QA-Aufnahme wird geladen…')}</p>}
      {!loading && !captures.length && !error && <div className="card-check-answer">
        <h3>{t('Browser-QA-Bericht mit Screenshot erforderlich')}</h3>
        {lastQaReport && <p>{t('Der letzte Browser-Test vom {0} enthält keinen Screenshot.', t.date(lastQaReport.endedAt, short))}</p>}
        <p>{t('Erstelle für diese Karte einen Screenshot in der lokalen Browser-QA. Bilder aus Kartenläufen werden im Designbereich separat angezeigt.')}</p>
        <button type="button" className="secondary-button" onClick={() => { onDismiss(); onOpenQa(); }}>
          {t('Zur Browser-QA')} <ArrowUpRight size={15} aria-hidden="true" /></button>
      </div>}
      {captures.length > 0 && <label className="card-check-field">{t('Screenshot aus der Browser-QA')}
        <select value={reportId} disabled={busy || loading} onChange={event => void loadCapture(event.target.value)}>
          {!reportId && <option value="">{t('QA-Bericht wählen')}</option>}
          {captures.map(item => <option key={item.id} value={item.id}>
            {t.date(item.endedAt, short)} · {item.viewportWidth} × {item.viewportHeight} · #{item.id.slice(0, 8)}
          </option>)}
        </select>
      </label>}
      {preview && <>
        {lastQaReport && lastQaReport.id !== reportId && <p role="status">
          {lastQaReport.screenshotAvailable ? t('Du siehst einen früheren Browser-Test. Der neueste Bericht vom {0} enthält einen eigenen Screenshot.', t.date(lastQaReport.endedAt, short))
            : t('Du siehst einen früheren Browser-Test. Der neueste Bericht vom {0} enthält keinen Screenshot.', t.date(lastQaReport.endedAt, short))}
        </p>}
        {preview.stale && <div className="card-check-answer">
          <p role="status">{t('Diese Browser-QA-Aufnahme ist veraltet oder keinem eindeutigen Kartenstand zugeordnet. Für eine neue Prüfung brauchst du einen neuen Browser-QA-Bericht mit Screenshot.')}</p>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => { onDismiss(); onOpenQa(); }}>
            {t('Zur Browser-QA')} <ArrowUpRight size={15} aria-hidden="true" /></button>
        </div>}
        <ImagePreview key={reportId} image={preview.image} />
        {preview.result ? <div className="card-check-answer" role="status">
          <h3><AgentIdentity name={preview.result.reviewerName} kind="codex" role="design" />
            <small>{preview.result.model && preview.result.model + ' · '}{t.date(preview.result.finishedAt, short)}</small></h3>
          <p>{preview.result.observation}</p>
          <small>{t('Gespeicherte Einschätzung zu diesem Bild. Du entscheidest über die Freigabe.')}</small>
        </div> : !preview.stale && <>
          <div className="card-check-balance"><span>{t('Projekt auf diesem Gerät')} · {t('letzte 24 Std.')}</span>
            <strong>{t('{0} von {1}', preview.attempts, preview.limit)}</strong></div>
          {busy ? <div className="card-check-working">
            <span role="status">{stopping ? t('Stopp angefordert…') : t('Codex prüft die Aufnahme…')}</span>
            <button type="button" className="secondary-button" disabled={stopping} onClick={() => void stop()}>
              <Square size={13} aria-hidden="true" />{t('Stoppen')}</button>
          </div> : preview.paused || paused ? <p role="status">{t('Das Projekt ist angehalten.')}</p>
            : preview.attempts >= preview.limit ? <p role="status">{t('Das Limit ist erreicht. Auch abgebrochene Versuche zählen.')}</p>
            : !reviewers.length ? <p role="status">{t('Aktiviere unter „Agenten“ ein Codex-CLI-Standardprofil ohne eigene Startoptionen.')}</p>
            : <>
              <label className="card-check-field">{t('Design prüfen mit')}
                <select value={reviewer?.id ?? ''} onChange={event => { setReviewerId(event.target.value); setConsent(''); }}>
                  <option value="">{t('Profil wählen')}</option>
                  {reviewers.map(item => <option key={item.id} value={item.id}>{item.name} · {item.model || t('CLI-Standard')}</option>)}
                </select>
              </label>
              <label className="card-check-option">
                <input type="checkbox" checked={!!authorization && consent === authorization} disabled={!authorization}
                  onChange={event => setConsent(event.target.checked ? authorization! : '')} />
                <span>{t('Dieses Bild darf an das Codex-Modell gehen.')}
                  <small>{t('Prüfe das Bild auf private Inhalte. Codex erhält auch die Ansichtsgröße und den Prüfauftrag. Jeder Versuch zählt und kann Kosten verursachen.')}</small>
                </span>
              </label>
              <button type="button" className="primary-button card-check-start" disabled={!authorization || authorization !== consent}
                onClick={() => void start()}><Eye size={16} aria-hidden="true" />{t('Bild prüfen')}</button>
            </>}
        </>}
      </>}
    </>}
    {mode === 'design' && <DesignReviewNotices key={card.projectId} projectId={card.projectId} />}
    {notice && <p role="status">{notice}</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {question && <div className="card-check-draft">
      <h3>{t('Rückfrage')}{finding && ` · ${t.message(specialistLabels[finding.role])}`}</h3><p>{t.message(question)}</p>
      {mode === 'design' && preview?.result && <DesignQuestionDelivery
        key={reportId + ':' + preview.result.finishedAt} cardId={card.id} reportId={reportId} question={question}
        finishedAt={preview.result.finishedAt} disabled={busy || paused || preview.paused} />}
      <label className="card-check-field">{t('Agent für einen neuen Auftrag')}
        <select ref={followUpField} value={target?.id ?? ''} disabled={busy} onChange={event => setRecipient(event.target.value)}>
          <option value="">{t('Profil wählen')}</option>{available.map(item =>
            <option key={item.id} value={item.id}>{agentOptionLabel(item)}{item.id === linked ? ` · ${t('Verknüpfter Lauf')}` : ''}</option>)}
        </select>
      </label>
      {!available.length ? <small>{t('Aktiviere unter „Agenten“ ein Profil für die Rückfrage.')}</small>
        : hasPrompt && agentId && target && target.id !== agentId
          ? <small role="status">{t('Damit wechselst du den Agenten für deinen gesamten Entwurf. Der bisherige Text bleibt erhalten.')}</small>
          : <small>{t('Ergänzt den Entwurf auf der Karte. Du prüfst den Text und startest den Agenten selbst.')}</small>}
      <button type="button" className="primary-button" disabled={busy || !target} onClick={() => void draft()}>
        {t('In Auftrag übernehmen')} <ArrowUpRight size={16} aria-hidden="true" />
      </button>
    </div>}
  </dialog>;
}
