import { useUiLanguage } from '../ui-language';
import { decisionCopy } from './decision-language';
import { languageLocale } from '../language';
import { useEffect, useRef, useState } from 'react';
import type { MemberTransferReceipt } from '../../main/team-member-transfer-store';
import type { TeamMemberReviewImport } from '../../main/team-member-review-import';
import type { TeamMemberReviewDiff } from '../../main/team-member-review-diff';
import type { IntegrationItem } from '../../shared/integration-queue';
import type { IntegrationEvidence } from '../../shared/integration-evidence';
import type { StudioAPI } from '../../shared/types';
import type { HostedTeamWorkspace } from '../../main/team-local-service';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { failureText } from '../failure-text';
import { adoptionText, ownFiles } from './adoption-language';
import { useDecisionPart } from './DecisionParts';
import { reviewDiffText } from './review-diff-language';
import { TeamMemberReviewChanges } from './TeamMemberReviewChanges';
import { useTeamResultText } from './team-result-language';
import { useTeamWorkText } from './team-work-phrases-language';
import './team-member-review-inbox.css';
type TestScriptPreview = Awaited<ReturnType<StudioAPI['previewIntegrationTestScript']>>;
/** Not the same as a test that is there and has not run. Only the main process can tell. */
const testMissing = (proof: IntegrationEvidence | null) => !!proof?.untested && proof.untested.script === null;

/** Host-only discovery. Quarantined bytes are not opened or integrated until the owner clicks. */
export function TeamMemberReviewInbox({ hosted, board }: {
  hosted: HostedTeamWorkspace;
  board: CollaborativeTeamBoard | null;
}) {
  const language = useUiLanguage();
  const t = decisionCopy[language];
  const work = useTeamWorkText(), view = reviewDiffText(language), result = useTeamResultText(), adoption = adoptionText(language);
  const locale = languageLocale(language);
  const [receipts, setReceipts] = useState<MemberTransferReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [opened, setOpened] = useState<TeamMemberReviewImport | null>(null);
  /** The comparison on screen. Without one there is nothing to decide about. */
  const [diff, setDiff] = useState<TeamMemberReviewDiff | null>(null);
  const changes = useRef<{ showAll: () => void }>(null);
  const [integrationItems, setIntegrationItems] = useState<IntegrationItem[]>([]);
  const [integrationLoaded, setIntegrationLoaded] = useState(false);
  const [integrationError, setIntegrationError] = useState('');
  const [integrationBusy, setIntegrationBusy] = useState(false);
  const [integrationEvidence, setIntegrationEvidence] = useState<IntegrationEvidence | null>(null);
  const [scriptPreview, setScriptPreview] = useState<TestScriptPreview | null>(null);
  const [scriptError, setScriptError] = useState('');
  const [scriptDraft, setScriptDraft] = useState('');
  /** The project has no test, and the owner wants to name one of its other scripts. */
  const [namingTest, setNamingTest] = useState(false);
  const request = useRef(0);
  const receiptGeneration = useRef(0);
  const receiptSequence = useRef(0);
  const testStepHeading = useRef<HTMLElement>(null);
  const focusTestStep = useRef(false);
  const projectId = hosted.projectId;
  const workspaceId = hosted.workspaceId;

  useEffect(() => {
    if (focusTestStep.current && testStepHeading.current) {
      testStepHeading.current.focus();
      focusTestStep.current = false;
    }
  }, [integrationEvidence, integrationItems]);

  async function loadIntegrationState(receipt: MemberTransferReceipt, currentRequest: number) {
    const items = await window.studio.integrationQueue(projectId);
    if (request.current !== currentRequest) return;
    setIntegrationItems(items); setIntegrationLoaded(true);
    const row = items.find((entry) => entry.sourceKind === 'member-transfer'
      && entry.transferId === receipt.manifest.transferId);
    if (!row) { setIntegrationEvidence(null); setScriptPreview(null); setScriptError(''); return; }
    const proof = await window.studio.integrationEvidence(receipt.manifest.cardId);
    if (request.current !== currentRequest) return;
    setIntegrationEvidence(proof); setScriptDraft(proof.configuredScript ?? proof.untested?.script ?? '');
    setScriptPreview(null); setScriptError('');
    if (row.state !== 'ready' || !proof.configuredScript) return;
    try {
      const script = await window.studio.previewIntegrationTestScript(receipt.manifest.cardId);
      if (request.current !== currentRequest) return;
      if (script.transferId !== receipt.manifest.transferId || script.sourceHead !== row.sourceHead
        || script.targetHead !== row.targetHead || script.scriptName !== proof.configuredScript) {
        throw new Error('Der Testbefehl gehört nicht mehr zu diesem Ergebnis. Git-Stand erneut prüfen.');
      }
      setScriptPreview(script);
    } catch (reason) {
      if (request.current === currentRequest) setScriptError(failureText(reason));
    }
  }

  useEffect(() => {
    let active = true;
    let pending = false;
    const generation = ++receiptGeneration.current;
    request.current += 1;
    focusTestStep.current = false;
    setReceipts([]); setLoading(true); setError(''); setOpened(null); setDiff(null);
    setIntegrationItems([]); setIntegrationLoaded(false); setIntegrationError(''); setIntegrationBusy(false);
    setIntegrationEvidence(null); setScriptPreview(null); setScriptError(''); setScriptDraft(''); setNamingTest(false);
    const load = async () => {
      if (!active || pending || document.hidden) return;
      pending = true;
      const sequence = ++receiptSequence.current;
      const current = () => active && receiptGeneration.current === generation && receiptSequence.current === sequence;
      try {
        const next = await window.studio.hostedTeamMemberReceipts(projectId);
        if (current()) { setReceipts(next.filter((receipt) => receipt.manifest.workspaceId === workspaceId)); setError(''); }
      } catch (reason) {
        if (current()) { setReceipts([]); setError(failureText(reason)); }
      } finally { pending = false; if (current()) setLoading(false); }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 10_000);
    return () => { active = false; receiptGeneration.current += 1; receiptSequence.current += 1;
      request.current += 1; clearInterval(timer); };
  }, [projectId, workspaceId]);

  async function openReview(receipt: MemberTransferReceipt) {
    if (busyId) return;
    const currentRequest = ++request.current;
    focusTestStep.current = false;
    setBusyId(receipt.manifest.transferId); setOpened(null); setDiff(null); setError('');
    setIntegrationItems([]); setIntegrationLoaded(false); setIntegrationError('');
    setIntegrationEvidence(null); setScriptPreview(null); setScriptError(''); setScriptDraft(''); setNamingTest(false);
    try {
      const result = await window.studio.openHostedTeamMemberReview({ projectId,
        transferId: receipt.manifest.transferId });
      if (request.current !== currentRequest) return;
      setOpened(result);
      try {
        await loadIntegrationState(receipt, currentRequest);
      } catch (reason) {
        if (request.current === currentRequest) setIntegrationError(failureText(reason));
      }
    } catch (reason) { if (request.current === currentRequest) setError(failureText(reason)); }
    finally { if (request.current === currentRequest) setBusyId(null); }
  }

  async function queueForIntegration(receipt: MemberTransferReceipt) {
    if (integrationBusy || busyId) return;
    const currentRequest = request.current;
    setIntegrationBusy(true); setIntegrationError('');
    try {
      await window.studio.enqueueHostedTeamMemberIntegration({ projectId,
        transferId: receipt.manifest.transferId });
      await loadIntegrationState(receipt, currentRequest);
    } catch (reason) {
      if (request.current === currentRequest) setIntegrationError(failureText(reason));
    } finally {
      if (request.current === currentRequest) setIntegrationBusy(false);
    }
  }

  async function refreshIntegration(receipt: MemberTransferReceipt) {
    if (integrationBusy || busyId) return;
    const currentRequest = request.current;
    setIntegrationBusy(true); setIntegrationError('');
    try {
      await window.studio.prepareIntegration(receipt.manifest.cardId);
      await loadIntegrationState(receipt, currentRequest);
    } catch (reason) {
      if (request.current === currentRequest) setIntegrationError(failureText(reason));
    } finally {
      if (request.current === currentRequest) setIntegrationBusy(false);
    }
  }

  async function saveTestScript(receipt: MemberTransferReceipt) {
    if (integrationBusy || busyId || !scriptDraft.trim()) return;
    const currentRequest = request.current;
    setIntegrationBusy(true); setIntegrationError('');
    try {
      await window.studio.setIntegrationTestScript({ projectId, scriptName: scriptDraft.trim() });
      await loadIntegrationState(receipt, currentRequest);
    } catch (reason) {
      if (request.current === currentRequest) setIntegrationError(failureText(reason));
    } finally { if (request.current === currentRequest) setIntegrationBusy(false); }
  }

  async function reviewIntegrationDiff(receipt: MemberTransferReceipt, row: IntegrationItem) {
    if (integrationBusy || busyId || !diff?.complete || diff.transferId !== receipt.manifest.transferId
      || diff.headCommit !== row.sourceHead || diff.hostHeadNow !== row.targetHead
      || diff.hostRelation !== 'at-base' || row.state !== 'ready' || !row.previewToken) return;
    if (!window.confirm(work('Hast du den angezeigten Diff für {0} gegen {1} geprüft? Die Bestätigung gilt nur für diese Karte und dieses Teamergebnis.', row.sourceHead.slice(0, 12), row.targetHead.slice(0, 12)))) return;
    const currentRequest = request.current;
    setIntegrationBusy(true); setIntegrationError('');
    try {
      const proof = await window.studio.attestIntegrationReview({ cardId: receipt.manifest.cardId, confirm: true,
        expectedMember: { transferId: receipt.manifest.transferId, previewToken: row.previewToken,
          sourceHead: row.sourceHead } });
      if (request.current !== currentRequest) return;
      // Attestation already returns evidence for the exact prepared source. Do not
      // repeat its expensive Git validation before asking for the script preview.
      setIntegrationEvidence(proof); setScriptDraft(proof.configuredScript ?? proof.untested?.script ?? '');
      setScriptPreview(null); setScriptError('');
      if (proof.review?.current) focusTestStep.current = true;
      if (proof.review?.current && proof.configuredScript) {
        try {
          const script = await window.studio.previewIntegrationTestScript(receipt.manifest.cardId);
          if (request.current !== currentRequest) return;
          if (script.transferId !== receipt.manifest.transferId || script.sourceHead !== row.sourceHead
            || script.targetHead !== row.targetHead || script.scriptName !== proof.configuredScript)
            throw new Error('Der Testbefehl gehört nicht mehr zu diesem Ergebnis. Git-Stand erneut prüfen.');
          setScriptPreview(script);
        } catch (reason) {
          if (request.current === currentRequest) setScriptError(failureText(reason));
        }
      }
    } catch (reason) {
      if (request.current === currentRequest) setIntegrationError(failureText(reason));
      try { await loadIntegrationState(receipt, currentRequest); } catch { /* Retain the visible error. */ }
    } finally { if (request.current === currentRequest) setIntegrationBusy(false); }
  }

  async function runMemberTest(receipt: MemberTransferReceipt, row: IntegrationItem) {
    if (integrationBusy || busyId || row.state !== 'ready' || !scriptPreview
      || scriptPreview.transferId !== receipt.manifest.transferId
      || scriptPreview.sourceHead !== row.sourceHead || scriptPreview.targetHead !== row.targetHead
      || !row.previewToken) return;
    if (!window.confirm(work('Jetzt npm run {0} für dieses Teamergebnis ausführen? Das angezeigte Pre-, Haupt- und Post-Skript stammt aus dem Quellcode und läuft lokal mit deinen Betriebssystemrechten. Benötigte Abhängigkeiten müssen im separaten Review-Checkout installiert sein; der Test ist keine Sicherheitssandbox.', scriptPreview.scriptName))) return;
    const currentRequest = request.current;
    setIntegrationBusy(true); setIntegrationError('');
    try {
      await window.studio.runIntegrationTest(receipt.manifest.cardId, scriptPreview.scriptHash,
        { transferId: receipt.manifest.transferId, previewToken: row.previewToken,
          sourceHead: row.sourceHead });
      await loadIntegrationState(receipt, currentRequest);
    } catch (reason) {
      if (request.current === currentRequest) setIntegrationError(failureText(reason));
      try { await loadIntegrationState(receipt, currentRequest); } catch { /* Retain the visible error. */ }
    } finally { if (request.current === currentRequest) setIntegrationBusy(false); }
  }

  /** With the name of the `author` it adopts a result that no test can check. */
  async function approveMemberIntegration(receipt: MemberTransferReceipt, row: IntegrationItem, author?: string) {
    const proof = integrationEvidence;
    if (integrationBusy || busyId || row.state !== 'ready' || row.transferId !== receipt.manifest.transferId
      || !proof?.review?.current || !row.previewToken) return;
    if (author === undefined ? proof.test?.state !== 'passed' || !proof.test.current
      || proof.test.exitCode !== 0 || proof.test.sourceHead !== row.sourceHead
      || proof.test.targetHead !== row.targetHead || !scriptPreview
      || proof.test.scriptHash !== scriptPreview.scriptHash : !testMissing(proof)) return;
    if (!window.confirm(author === undefined
      ? work('Die geprüften Commits {0} jetzt ausdrücklich in {1} übernehmen? Branchloom prüft Karte, Quittung, Diff, Test und Ziel-HEAD unmittelbar vor dem Fast-Forward erneut.', row.sourceHead.slice(0, 12), row.targetBranch)
      : work('Das Ergebnis von {0} ohne Test in {1} übernehmen? Einen Fehler darin merkst du erst beim Ausprobieren.', author, row.targetBranch))) return;
    const currentRequest = request.current;
    setIntegrationBusy(true); setIntegrationError('');
    try {
      await window.studio.approveIntegration({ cardId: receipt.manifest.cardId, confirm: true, ...(author !== undefined && { withoutTest: true }),
        expectedMember: { transferId: receipt.manifest.transferId, previewToken: row.previewToken,
          sourceHead: row.sourceHead } });
      await loadIntegrationState(receipt, currentRequest);
    } catch (reason) {
      if (request.current === currentRequest) setIntegrationError(failureText(reason));
      try { await loadIntegrationState(receipt, currentRequest); } catch { /* Retain the visible error. */ }
    } finally { if (request.current === currentRequest) setIntegrationBusy(false); }
  }

  const spokenFor = useDecisionPart(receipts.length || error ? 'open' : loading ? 'loading' : 'quiet');
  return <section className="team-member-review-inbox" aria-label={t.results} data-empty={!loading && !receipts.length && !error || undefined}
    data-spoken-for={spokenFor || undefined} hidden={spokenFor}>
    <div className="team-section-heading"><div><h3>{t.received}</h3>
      <p>{t.packageHint}</p></div>
      <button type="button" className="text-button" onClick={() => {
        const generation = receiptGeneration.current;
        const sequence = ++receiptSequence.current;
        const current = () => receiptGeneration.current === generation && receiptSequence.current === sequence;
        setLoading(true); setError('');
        void window.studio.hostedTeamMemberReceipts(projectId).then((next) => {
          if (current()) setReceipts(next.filter((receipt) => receipt.manifest.workspaceId === workspaceId));
        }).catch((reason: unknown) => { if (current()) { setReceipts([]); setError(failureText(reason)); } })
          .finally(() => { if (current()) setLoading(false); });
      }}>{t.refresh}</button></div>
    {error ? <p className="inline-error" role="alert">{t.resultsError}: {work.message(error)}</p> : null}
    {loading && !receipts.length ? <p className="team-workspace-muted">{t.resultsLoading}</p> : null}
    {!loading && !error && !receipts.length ? <p className="team-workspace-muted">{t.resultsEmpty}</p> : null}
    {receipts.length ? <ul className="team-member-review-list">{receipts.map((receipt) => {
      const item = receipt.manifest;
      const integration = integrationItems.find((entry) => entry.sourceKind === 'member-transfer' && entry.transferId === item.transferId);
      const otherIntegration = integrationItems.find((entry) => entry.cardId === item.cardId && entry.id !== integration?.id && entry.state !== 'integrated');
      const comparison = diff?.transferId === item.transferId ? diff : null;
      const readyForEvidence = !integrationError && integration?.state === 'ready' && Boolean(integration.previewToken)
        && comparison?.headCommit === integration.sourceHead && comparison.hostHeadNow === integration.targetHead
        && comparison.hostRelation === 'at-base';
      const reviewCurrent = readyForEvidence && integrationEvidence?.review?.current === true;
      const testCurrent = readyForEvidence && integrationEvidence?.test?.current === true
        && integrationEvidence.test.state === 'passed' && integrationEvidence.test.exitCode === 0
        && integrationEvidence.test.sourceHead === integration.sourceHead
        && integrationEvidence.test.targetHead === integration.targetHead
        && scriptPreview?.scriptHash === integrationEvidence.test.scriptHash;
      const noTest = reviewCurrent && testMissing(integrationEvidence);
      const memberName = hosted.members.find((member) => member.id === item.memberId)?.displayName ?? t.former;
      const cardTitle = board?.cards.find((card) => card.id === item.cardId)?.title ?? `${t.card} ${item.cardId.slice(0, 8)}`;
      return <li key={item.transferId}>
        <div className="team-member-review-main"><div><strong>{cardTitle}</strong><span>{memberName} · {new Date(receipt.receivedAt).toLocaleString(locale)}</span></div>
          <button type="button" className="secondary-button" disabled={busyId !== null}
            onClick={() => void openReview(receipt)}>{busyId === item.transferId ? t.checkingPackage : opened?.transferId === item.transferId ? t.recheckPackage : t.isolated}</button></div>
        <div className="team-member-review-meta"><span>{work('{0} Dateien', item.changedPaths.length)}</span>
          <span>{work('{0} KiB', Math.ceil(item.bundleBytes / 1024))}</span>
          <span>{item.baseCommit.slice(0, 8)} → {item.headCommit.slice(0, 8)}</span>
          <span>{integration?.state === 'integrated' ? t.integrated.replace('{branch}', () => integration.targetBranch) : t.pendingIntegration}</span></div>
        <details><summary>{t.paths}</summary><ul>{item.changedPaths.map((path) => <li key={path}>{path}</li>)}</ul></details>
        {opened?.transferId === item.transferId ? <div className="team-member-review-preview" role="region" aria-label={work('Isolierter Ergebnis-Diff')}>
          <p className="team-member-review-opened" role="status">{integration?.state === 'integrated'
            ? work('Ergebnis in {0} übernommen.', integration.targetBranch) : work('Review-Checkout geprüft. Der Projektstand wurde nicht geändert.')}</p>
          {opened.hostAdvancedSinceBase && !diff ? <p className="team-member-review-warning" role="status">{work('Der Host ist seit der reservierten Basis weitergelaufen. Änderungen müssen vor einer Übernahme erneut verglichen werden.')}</p> : null}
          {comparison && integration?.state !== 'integrated' && comparison.hostRelation !== 'at-base' ? <p className="team-member-review-warning" role="status">{comparison.hostRelation === 'diverged'
            ? work('Der Host hat sich von der reservierten Git-Basis entfernt. Diese Vorschau kann nicht direkt übernommen werden.')
            : work('Der Host hat seit der reservierten Basis weitere Commits. Vor einer Übernahme ist ein neuer Vergleich nötig.')}</p> : null}
          <TeamMemberReviewChanges ref={changes} projectId={projectId} transferId={item.transferId} onShown={setDiff}
            hint={integration?.state === 'integrated'
              ? work('Lesende Diff-Vorschau bis 256 KiB. Die Übernahme wurde getrennt bestätigt und geprüft.')
              : work('Lesende Diff-Vorschau bis 256 KiB. Der Diff allein ist kein Testnachweis oder eine Freigabe.')} />
          <details className="team-member-review-path"><summary>{work('Review-Checkout-Pfad')}</summary><code>{opened.reviewPath}</code></details>
          {comparison ? <div className="team-member-review-integration" aria-label={work('Übernahme vorbereiten')}>
            <div><strong>{work('Übernahme')}</strong><span>{integration ? `${work('Warteschlange')} · ${integration.targetBranch}` : work('Projektstand bleibt bis zur Freigabe unverändert')}</span></div>
            {!integrationLoaded ? integrationError ? null : <p role="status">{work('Integrationsstand wird geladen…')}</p> : integration ? <>
              <p role="status">{integration.state === 'integrated' ? work('In den Zielbranch übernommen.')
                : integration.state === 'integrating' ? work('Git-Ausgang wird geprüft.')
                  : integration.state === 'blocked' ? work('Blockiert.') : integration.state === 'ready' ? work('Git-Stand bereit; Diff und Test müssen noch geprüft werden.')
                    : work('Wartet auf Git-Prüfung.')}{integration.reason ? ` ${work.message(integration.reason)}` : ''}</p>
               {integration.state !== 'integrated' && integration.state !== 'integrating' ? <button type="button"
                 className={integration.state === 'ready' ? 'text-button' : 'secondary-button'}
                 disabled={integrationBusy} onClick={() => void refreshIntegration(receipt)}>{integrationBusy ? work('Prüfe…') : integration.state === 'ready' ? work('Git-Stand erneut prüfen') : work('Git-Stand prüfen')}</button> : null}
              {integration.state === 'ready' ? <div className="team-member-review-checks">
                <p>{integrationEvidence?.review ? integrationEvidence.review.current ? work('Diff-Prüfung: aktuell') : work('Diff-Prüfung: veraltet') : work('Diff-Prüfung: offen')} · {integrationEvidence?.test ? integrationEvidence.test.state === 'passed' && integrationEvidence.test.current ? work('Integrationstest: bestanden')
                    : integrationEvidence.test.state === 'running' ? work('Integrationstest: läuft') : integrationEvidence.test.state === 'failed' ? work('Integrationstest: fehlgeschlagen') : work('Integrationstest: veraltet') : testMissing(integrationEvidence) ? work('Integrationstest: nicht vorhanden') : work('Integrationstest: offen')}</p>
                 {integrationEvidence?.openFiles ? <p>{ownFiles(adoption, testCurrent)}</p> : null}
                 {!reviewCurrent ? <div className="team-member-review-step">
                   <strong>1 · {work('Diff prüfen')}</strong><p>{comparison.complete
                     ? work('Sieh dir die Änderungen oben an. Erst deine Bestätigung öffnet den Testschritt.') : view('incomplete')}</p>
                   {comparison.complete ? null : <button type="button" className="secondary-button" onClick={() => changes.current?.showAll()}>{view('showAll')}</button>}
                   <button type="button" className="secondary-button" disabled={integrationBusy || !readyForEvidence || !comparison.complete}
                     onClick={() => void reviewIntegrationDiff(receipt, integration)}>{work('Diff geprüft bestätigen')}</button>
                 </div> : noTest && !namingTest ? <div className="team-member-review-step">
                   <strong ref={testStepHeading} tabIndex={-1}>2 · {work('Übernahme')}</strong>
                   <p className="team-member-review-warning">{result('Dieses Projekt hat keinen Test. Niemand hat geprüft, ob danach noch alles läuft.')}</p>
                   <div className="team-member-review-choice">
                     <button type="button" className="primary-button" disabled={integrationBusy}
                       onClick={() => void approveMemberIntegration(receipt, integration, memberName)}>{adoption('withoutTest')}</button>
                     {integrationEvidence?.untested?.others ? <button type="button" className="text-button" disabled={integrationBusy}
                       onClick={() => setNamingTest(true)}>{adoption('nameTest')}</button> : null}
                   </div>
                 </div> : <div className="team-member-review-step"><strong ref={testStepHeading} tabIndex={-1}>2 · {work('Test prüfen')}</strong>
                <div className="team-member-review-script-config">
                  <label htmlFor={`member-test-script-${item.transferId}`}>{work('Integrationstest')} <span>npm run</span></label>
                  <input id={`member-test-script-${item.transferId}`} value={scriptDraft} maxLength={64} autoFocus={namingTest}
                    disabled={integrationBusy} onChange={(event) => setScriptDraft(event.target.value)} placeholder="test" />
                  <button type="button" className="text-button" disabled={integrationBusy || !scriptDraft.trim()
                    || scriptDraft.trim() === (integrationEvidence?.configuredScript ?? '')}
                    onClick={() => void saveTestScript(receipt)}>{work('Skript speichern')}</button>
                </div>
                <p>{work('Das gespeicherte Skript stammt aus dem importierten Commit. Es läuft erst nach deiner ausdrücklichen Bestätigung mit deinen lokalen Rechten.')}</p>
                {scriptPreview && scriptPreview.transferId === item.transferId
                  && scriptPreview.sourceHead === integration.sourceHead && scriptPreview.targetHead === integration.targetHead
                  ? <details className="team-member-review-script" open>
                    <summary>{work('Testbefehl ansehen')} · {scriptPreview.scriptName} · <code title={scriptPreview.scriptHash}>{scriptPreview.scriptHash.slice(0, 12)}</code></summary>
                    {scriptPreview.preScript ? <div><span>{work('Vorher')} · pre{scriptPreview.scriptName}</span><pre>{scriptPreview.preScript}</pre></div> : null}
                    <div><span>{work('Hauptskript')} · {scriptPreview.scriptName}</span><pre>{scriptPreview.scriptBody}</pre></div>
                    {scriptPreview.postScript ? <div><span>{work('Danach')} · post{scriptPreview.scriptName}</span><pre>{scriptPreview.postScript}</pre></div> : null}
                    <p>{work('Pre-, Haupt- und Post-Skript laufen lokal mit deinen Betriebssystemrechten. Benötigte Abhängigkeiten müssen im separaten Review-Checkout installiert sein; Branchloom teilt keine Host-Abhängigkeiten. Der temporäre Test-Checkout ist keine Sicherheitssandbox.')}</p>
                  </details> : null}
                {scriptError ? <p className="inline-error" role="alert">{work('Testbefehl nicht verfügbar: {0}', work.message(scriptError))}</p> : null}
                {scriptPreview && readyForEvidence ? <button type="button" className="secondary-button" disabled={integrationBusy}
                  onClick={() => void runMemberTest(receipt, integration)}>{integrationBusy ? work('Prüfung läuft…') : work('npm run {0} starten', scriptPreview.scriptName)}</button> : null}
                {integrationEvidence?.test?.outputTail ? <details><summary>{work('Letzte Testausgabe')}</summary>
                  <pre className="team-member-review-test-output">{integrationEvidence.test.outputTail}</pre></details> : null}
                 {!testCurrent ? <p>{work('Übernahme erst nach bestandenem Test für genau dieses Ergebnis.')}</p> : null}
                 </div>}
                 {reviewCurrent && testCurrent ? <div className="team-member-review-step">
                   <strong>3 · {work('Übernahme')}</strong><p>{work('Diff und Integrationstest sind für diesen Git-Stand aktuell.')}</p>
                   <button type="button" className="primary-button" disabled={integrationBusy}
                     onClick={() => void approveMemberIntegration(receipt, integration)}>{work('Geprüft übernehmen')}</button>
                 </div> : null}
              </div> : null}
            </> : otherIntegration ? <p role="status">{work('Für diese Karte ist bereits ein anderes Ergebnis in der Warteschlange.')}</p>
              : comparison.hostRelation !== 'at-base' ? <p role="status">{work('Der Host steht nicht mehr auf der reservierten Basis. Dieses Ergebnis kann derzeit nicht vorgemerkt werden.')}</p>
                : <button type="button" className="secondary-button" disabled={integrationBusy}
                  onClick={() => void queueForIntegration(receipt)}>{integrationBusy ? work('Merke vor…') : work('Zur Übernahme vormerken')}</button>}
            {integrationError ? <p className="inline-error" role="alert">{work('Integrationsstand nicht verfügbar: {0}', work.message(integrationError))}</p> : null}
          </div> : null}
        </div> : null}
      </li>;
    })}</ul> : null}
  </section>;
}
