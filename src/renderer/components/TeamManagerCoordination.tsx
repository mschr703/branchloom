import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronRight, Network } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { TeamManagerSettings } from '../../main/team-manager-settings';
import { TEAM_AGREEMENT_LIMIT } from '../../shared/team-coordination';
import { TEAM_BASE_GROUPED } from '../../shared/team-card-base';
import { TEAM_ORDER_CYCLE, TEAM_ORDER_LOCKED, type TeamRunOrderChange } from '../../shared/team-run-order';
import { validManagerCheck, validManagerFile } from '../../shared/team-manager-check-validation';
import type {
  TeamManagerCheck, TeamManagerCoordinationOverview, TeamManagerGroupStatus, TeamManagerProposal, TeamManagerScope,
} from '../../shared/team-manager-coordination';
import { testedDetail } from '../../shared/topic-delegation';
import { TechnicalDecision } from './TechnicalDecision';
import { TeamConflictComparison } from './TeamConflictComparison';
import { TeamManagerNextStep } from './TeamManagerNextStep';
import { TeamJointReview } from './TeamJointResults';
import { useUiLanguage } from '../ui-language';
import { jointDiscrepancy, jointLabels } from '../manager-joint-checks';
import { hiddenResults } from '../team-manager-evidence';
import { areasForMember } from '../team-work-areas';
import { TeamAreaPanel, useAreaExpiry } from './TeamWorkAreas';
import { areaText } from './team-work-area-language';
import { AgentIdentity } from './AgentIdentity';
import { isAdviceProgram } from '../../shared/advice';
import { dimensions, type JoinPoint } from '../../shared/team-join-point';
import { useTeamRunText, type TeamRunPhrase, type TeamRunText } from './team-run-phrases-language';
import './team-manager-coordination.css';

interface Props extends TeamManagerScope {
  memberId: string;
  canManage?: boolean;
  /** Without code access no file check is offered or described. The coordinator withholds its contents. */
  readsCode?: boolean;
  board: CollaborativeTeamBoard;
  offline: boolean;
  deviceSuggestions?: TeamManagerProposal[];
  onOverview?: (value: TeamManagerCoordinationOverview | null) => void;
  standalone?: boolean;
  /** One of several sections. It stays closed until somebody or a suggestion opens it. */ closed?: boolean;
  workflow?: boolean;
  canReorder?: boolean;
  onSaving?: (saving: boolean) => void;
  /** A board hint opens the same editor. The authenticated read must still contain the exact suggestion. */
  review?: { proposal: TeamManagerProposal; current: boolean; cancel: () => void; saving: (pending: boolean) => void };
  refresh: number;
  cardEditing: boolean;
  onEditing: (value: boolean) => void;
  onOpenCard?: (id: string) => void;
  onSelect: (id: string) => void;
  onSaved: (id: string) => void;
  onAccessDenied: () => void;
}

type Item = TeamManagerProposal | TeamManagerGroupStatus;
type Card = CollaborativeTeamBoard['cards'][number];
type Direction = { before: Card; after: Card };
type Editor = { item: Item; agreement: string; enabled: boolean; check: TeamManagerCheck;
  order?: { before: string; after: string; mutationId: string } };
const identity = (item: Item) => [...item.cardIds].sort().join('/');
const label = (t: TeamRunText, id: string, cards: Map<string, Card>) => cards.get(id)?.title || t('Karte #{0}', id.slice(0, 6));
const runState = { waiting: 'Lauf fehlt', running: 'Läuft', uncertain: 'Lauf unbestätigt', failed: 'Lauf fehlgeschlagen', finished: 'Lauf beendet' } as const satisfies Record<string, TeamRunPhrase>;
const status = { waiting: 'Wartet', running: 'Läuft', failed: 'Prüfung fehlgeschlagen', blocked: 'Blockiert',
  unchecked: 'Ungeprüft', passed: 'Feldnamen stimmen überein' } as const satisfies Record<TeamManagerGroupStatus['state'], TeamRunPhrase>;
const isOffline = (reason: unknown) => /Coordinator is unavailable|HTTP 5\d\d|worker is unavailable/.test(String(reason));
export const managerAccessDenied = (reason: unknown) =>
  /Team access was revoked|Team action is not permitted|Team account changed|Teamkonto hat sich geändert|HTTP 40[13]/.test(String(reason));
const asDate = (t: TeamRunText, stamp: string) => Number.isFinite(Date.parse(stamp))
  ? t.date(stamp, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';

function unavailable(item: Item, cards: Map<string, Card>) {
  return item.cardIds.some(id => {
    const card = cards.get(id);
    return !Number.isSafeInteger(item.expectedCards[id]) || (card && card.revision !== item.expectedCards[id])
      || (!('groupId' in item) && (!card || card.coordination || card.completedAt));
  });
}

function running(item: Item, cards: Map<string, Card>) {
  return ('groupId' in item && item.locked) || item.cardIds.some(id => cards.get(id)?.runningSince || cards.get(id)?.memberRun);
}

function proposalsFor(report: TeamManagerCoordinationOverview, suggestions: TeamManagerProposal[], cards: Map<string, Card>, preferLocal: boolean) {
  const claimed = new Set(report.groups.flatMap(group => group.cardIds));
  const distinct = new Map<string, TeamManagerProposal>();
  const candidates = preferLocal ? [...suggestions, ...report.proposals] : [...report.proposals, ...suggestions];
  for (const item of candidates) {
    const key = identity(item);
    if (item.cardIds.some(id => claimed.has(id)) || unavailable(item, cards)) continue;
    const previous = distinct.get(key);
    // A confirmed request for advice may add direction to an already detected pair.
    if (!previous || (previous.source === 'evidence' && item.source === 'manager' && item.suggestedPredecessorId))
      distinct.set(key, item);
  }
  return [...distinct.values()];
}

/** A suggestion becomes the draft of the person who confirms it, so it starts in their language. */
function startEdit(t: TeamRunText, item: Item): Editor {
  const check = 'groupId' in item ? item.check : null;
  return { item, agreement: 'groupId' in item ? item.agreement : t.message(item.agreement), enabled: 'groupId' in item, check: check ?? {
    kind: 'json-fields', mappingCardId: '', recordsCardId: '', mappingFile: '', recordsFile: '',
  } };
}

function waitingFor(t: TeamRunText, group: TeamManagerGroupStatus, cards: Map<string, Card>) {
  const asking = group.cardIds.filter(id => {
    const link = cards.get(id)?.coordination;
    return link?.id === group.groupId && link.askedHere;
  });
  if (asking.length === 2 && group.cardIds.length === 2) return t('Beide Karten warten aufeinander.');
  if (asking.length) {
    const peer = group.cardIds.length === 2 && group.cardIds.find(id => id !== asking[0]);
    const names = asking.map(id => label(t, id, cards)).join(', ');
    return peer ? t('{0} {1|wartet|warten} auf {2}.', names, asking.length, label(t, peer, cards))
      : t('{0} {1|wartet|warten} auf Antworten anderer Karten.', names, asking.length);
  }
  const waiting = group.runs.filter(run => run.state === 'waiting');
  if (waiting.length && waiting.length < group.cardIds.length)
    return t('Lauf ausstehend für {0}.', waiting.map(run => t('„{0}“', label(t, run.cardId, cards))).join(', '));
  return '';
}

function GroupEvidence({ group, cards, issue, readsCode }: { group: TeamManagerGroupStatus; cards: Map<string, Card>; readsCode: boolean;
  issue?: ReturnType<typeof jointDiscrepancy> }) {
  const t = useTeamRunText();
  const waiting = waitingFor(t, group, cards);
  const check = group.check;
  const blocked = group.runs.find(r => r.state === 'waiting' && cards.get(r.cardId)?.runGate?.canStart === false);
  const predecessor = blocked && cards.get(blocked.cardId)?.runGate?.dependencies.find(d => d.status === 'blocked');
  const next = blocked && predecessor && group.state === 'waiting' && !group.stale
    ? t('Zuerst „{0}“, danach „{1}“.', label(t, predecessor.prerequisiteCardId, cards), label(t, blocked.cardId, cards))
    : null;
  return <>
    <p>{issue ? issue.reason + ' ' + issue.next : next ?? t.message(group.detail)}</p>
    {!next && waiting && <p className="manager-wait">{waiting}</p>}
    <details className="manager-evidence">
      <summary>{t('Absprache und Belege')} · {t('Version {0}', group.revision)}</summary>
      <p>{group.agreement}</p>
      {check?.point && <p><strong>{t('Anschluss')}</strong>{' · '}<bdi>{check.point.x}, {check.point.y}, {check.point.z}</bdi>
        {' · '}{t('Breite')} {check.point.width} × {t('Höhe')} {check.point.height} {check.point.unit}
        {' · '}{t('Richtung')} {check.point.heading}° ↔ {(check.point.heading + 180) % 360}°</p>}
      {group.cardIds.map(id => {
        const run = group.runs.find(entry => entry.cardId === id);
        return <div key={id}>
          <strong>{label(t, id, cards)}</strong>
          {check && (check.mappingCardId === id ? <span>{t(check.point ? 'Übergang' : 'Feldzuordnung')} · {check.mappingFile}</span>
            : check.recordsCardId === id && <span>{t(check.point ? 'Gegenseite' : 'Datensätze')} · {check.recordsFile}</span>)}
          <span>{t(run ? runState[run.state] : 'Kein Laufbeleg')}
            {run?.runId && ` · ${t('Lauf #{0}', run.runId.slice(0, 8))}`}
            {run?.at && <time dateTime={run.at}> · {asDate(t, run.at)}</time>}
          </span>
          {run?.digest && <span title={run.digest}>{t('Dateifingerabdruck')} · {run.digest.slice(0, 12)}…</span>}
        </div>;
      })}
      {group.combinedTest ? <p>{t('Gemeinsamer npm-Test')} · <code title={group.combinedTest.head}>{group.combinedTest.head.slice(0, 10)}</code>
        {' · '}<time dateTime={group.combinedTest.at}>{asDate(t, group.combinedTest.at)}</time>
        {check && ` · ${t(check.point ? 'Maße stimmen überein' : 'Feldprüfung bestanden')}`}</p>
        : readsCode && !check?.point && <p>{check ? t('Die Feldprüfung vergleicht Feldnamen und einheitliche Datentypen.') : t('Keine Feldprüfung vereinbart.')}
          {' '}{t('Ob die Funktionen zusammenspielen, muss ein Test zeigen.')}</p>}
    </details>
  </>;
}

function directions(item: Item | undefined, cards: Map<string, Card>): Direction[] {
  if (!item || 'groupId' in item || item.cardIds.length !== 2 || unavailable(item, cards)) return [];
  const first = cards.get(item.cardIds[0]!), second = cards.get(item.cardIds[1]!);
  if (!first || !second || first.id === second.id || first.completedAt || second.completedAt) return [];
  return [{ before: first, after: second }, { before: second, after: first }];
}

const full = ({ after }: Direction) => (after.runGate?.dependencies.length ?? 0) >= 8;
const cardName = (card: Card, peer: Card) => card.title === peer.title ? card.title + ' · #' + card.id.slice(0, 6) : card.title;

function OrderChoice({ draft, choices, existing, disabled, update }: {
  draft: Editor; choices: Direction[]; existing?: Direction; disabled: boolean; update: (next: Editor) => void;
}) {
  const t = useTeamRunText();
  const hint = useId();
  const item = draft.item;
  const suggested = 'source' in item && item.source === 'manager'
    ? choices.find(pair => pair.before.id === item.suggestedPredecessorId) : undefined;
  const chosen = existing ?? choices.find(pair => pair.before.id === draft.order?.before);
  return <div className="manager-order-choice">
    {!existing && <label>{t('Startreihenfolge')}
      <select value={draft.order?.before ?? ''} disabled={disabled} aria-describedby={hint} onChange={event => {
        const direction = choices.find(pair => pair.before.id === event.currentTarget.value);
        update({ ...draft, order: direction && { before: direction.before.id, after: direction.after.id,
          mutationId: crypto.randomUUID() } });
      }}>
        <option value="">{t('Keine neue Abhängigkeit')}</option>
        {choices.map(pair => <option key={pair.before.id} value={pair.before.id} disabled={full(pair)}>
          {t('Zuerst {0}', cardName(pair.before, pair.after))}{full(pair) && ` · ${t('Bereits acht Vorgänger')}`}
        </option>)}
      </select>
    </label>}
    <p id={hint} className="manager-order-preview" role="status">{chosen ? <>
      {t.rich('„{0}“ wartet auf das bestätigte Ergebnis von „{1}“.', <bdi>{cardName(chosen.after, chosen.before)}</bdi>,
        <bdi>{cardName(chosen.before, chosen.after)}</bdi>)}{existing && ` ${t('Die bestehende Reihenfolge bleibt erhalten.')}`}
    </> : suggested && !full(suggested) ? t.rich('Der Manager schlägt „{0}“ als Vorgänger vor. Du entscheidest, ob du die Reihenfolge festlegst.',
      <bdi>{cardName(suggested.before, suggested.after)}</bdi>) :
      t('Die Absprache allein legt keine Reihenfolge fest.')}</p>
  </div>;
}

function CheckEditor({ draft, cards, update }: { draft: Editor; cards: Map<string, Card>; update: (next: Editor) => void }) {
  const t = useTeamRunText();
  const { check, item } = draft;
  const { mappingCardId, recordsCardId, mappingFile, recordsFile } = check;
  const change = (patch: Partial<TeamManagerCheck>) => update({ ...draft, check: { ...check, ...patch } });
  const point = check.point;
  const choose = (withPoint: boolean) => {
    const { point: oldPoint, ...rest } = check;
    update({ ...draft, check: withPoint ? { ...rest, kind: 'join-point', point: oldPoint ?? {
      unit: 'stud', x: NaN, y: NaN, z: NaN, heading: NaN, width: NaN, height: NaN,
    } } : { ...rest, kind: 'json-fields' } });
  };
  const invalidPath = (mappingFile && !validManagerFile(mappingFile)) || (recordsFile && !validManagerFile(recordsFile));
  const same = mappingFile && recordsFile && mappingFile.normalize('NFC').toLowerCase() === recordsFile.normalize('NFC').toLowerCase();
  return <>
    <label className="manager-check-toggle">
      <input type="checkbox" checked={draft.enabled} onChange={event => update({ ...draft, enabled: event.currentTarget.checked })} />
      {t('Zwei Dateien prüfen')}
    </label>
    {draft.enabled ? <div className="manager-check">
      <div className="manager-connection-kind">
        <button type="button" aria-pressed={!point} onClick={() => choose(false)}>{t('Feldnamen')}</button>
        <button type="button" aria-pressed={!!point} onClick={() => choose(true)}>{t('Anschluss')}</button>
      </div>
      <label className="manager-connection-owner">{t(point ? 'Welche Karte baut den Übergang?' : 'Karte für die Feldzuordnung')}
        <select value={mappingCardId} required onChange={event => {
          const id = event.currentTarget.value;
          change({ mappingCardId: id, recordsCardId: id ? item.cardIds.find(other => other !== id)! : '' });
        }}>
          <option value="">{t('Karte wählen')}</option>
          {item.cardIds.map(id => <option key={id} value={id}>{label(t, id, cards)} · #{id.slice(0, 6)}</option>)}
        </select>
      </label>
      {point && <>
        <p>{t('Weltkoordinaten in ganzen Zahlen. Y zeigt nach oben. 0° zeigt nach +Z, 90° nach +X. Die Gegenseite zeigt zurück.')}</p>
        <div className="manager-connection-values">
          <label>{t('Einheit')}
            <select value={point.unit} onChange={event => change({ point: { ...point, unit: event.currentTarget.value as JoinPoint['unit'] } })}>
              {['stud', 'cm', 'm'].map(unit => <option key={unit}>{unit}</option>)}
            </select>
          </label>
          {dimensions.map(key => <label key={key}>{key === 'heading' ? t('Richtung (°)') : key === 'width' ? t('Breite') :
            key === 'height' ? t('Höhe') : key.toUpperCase()}
            <input type="number" step={1} required name={key}
              min={key === 'width' || key === 'height' ? 1 : key === 'heading' ? 0 : -1000000}
              max={key === 'heading' ? 359 : 1000000} value={Number.isFinite(point[key]) ? point[key] : ''}
              onChange={event => change({ point: { ...point, [key]: event.currentTarget.valueAsNumber } })} />
          </label>)}
        </div>
      </>}
      <label>{t(point ? 'Messdatei für den Übergang' : 'Feldzuordnung (JSON)')}
        <input required value={mappingFile} placeholder={point ? 'station.json' : 'shop.json'} maxLength={300} spellCheck={false}
          aria-invalid={Boolean(mappingFile && !validManagerFile(mappingFile))} onChange={event => change({ mappingFile: event.currentTarget.value })} />
        {!point && <small>{t('Beispiel für shop.json')} · <code>{'{"Bestand":"stock"}'}</code></small>}
      </label>
      <label>{t(point ? 'Messdatei der Gegenseite' : 'Datei mit Datensätzen')}{recordsCardId && ' · ' + label(t, recordsCardId, cards)}
        <input required value={recordsFile} placeholder={point ? 'track.json' : 'inventory.json'} maxLength={300} spellCheck={false}
          aria-invalid={Boolean(recordsFile && !validManagerFile(recordsFile))} onChange={event => change({ recordsFile: event.currentTarget.value })} />
        {!point && <small>{t('Beispiel für inventory.json')} · <code>{'[{"stock":0}]'}</code></small>}
      </label>
      {invalidPath || same ? <p role="alert">{same ? t('Wähle zwei verschiedene Dateien.')
        : t('Gib relative JSON-Pfade mit / an. Private Dateien und Konfigurationsdateien sind ausgeschlossen.')}</p>
        : point ? <p>{t('Jede Karte liefert eigene Messwerte. Die Prüfung vergleicht beide Dateien mit dieser Vorgabe. Ob der Übergang funktioniert, zeigt erst der Test im Projekt.')}</p>
        : <p>{t('Im Beispiel braucht jeder Datensatz das Feld „stock“. Beide Pfade beginnen im Projektordner.')}</p>}
      {!point && <p>{t('Für die Prüfung brauchen beide Karten einen Lauf mit dieser Absprache. Der Server erhält Hashes der Feldnamen und den Dateifingerabdruck. Die Dateien bleiben lokal.')}</p>}
    </div> : 'groupId' in item && item.check && <p role="status">{t(item.check.point ? 'Anschlussprüfung entfernen' : 'Die Bestätigung entfernt die bisherige Feldprüfung.')}</p>}
  </>;
}

export function TeamManagerCoordination(props: Props) {
  if (!props.memberId || typeof window.studio?.teamManagerCoordination !== 'function') return null;
  return <ProjectManager key={[props.workspaceId, props.projectId, props.memberId, props.canManage].join('/')} {...props} />;
}

function ProjectManager({ workspaceId, projectId, memberId, canManage: workspaceAllows, readsCode = true, board, offline, refresh, cardEditing, onEditing, onOpenCard,
  onSelect, onSaved, onAccessDenied, deviceSuggestions, onOverview, review, standalone = false, closed = false, workflow = false, canReorder = true, onSaving }: Props) {
  const t = useTeamRunText();
  const panelId = useId();
  const language = useUiLanguage();
  const [joint, setJoint] = useState<string>();
  const startsOpen = workflow || standalone && !closed;
  const [expanded, setExpanded] = useState(startsOpen);
  useEffect(() => { if (deviceSuggestions?.length) setExpanded(true); }, [deviceSuggestions]);
  const [more, setMore] = useState(false);
  const [report, setReport] = useState<TeamManagerCoordinationOverview | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'offline' | 'failed' | 'unsupported'>('loading');
  const [settings, setSettings] = useState<TeamManagerSettings | null>(null);
  const [results, setResults] = useState<TeamManagerProposal[] | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [draft, setDraft] = useState<Editor | null>(() => review ? startEdit(t, review.proposal) : null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const reads = useRef(0);
  const analysis = useRef(0);
  const writes = useRef(0);
  const writing = useRef(false);
  const scope = { workspaceId, projectId, expectedMemberId: memberId };
  const ready = state === 'ready' && !offline;
  // The result window asks the team server itself. Only a refusal here closes it, not a missing answer.
  const refused = state === 'failed' || state === 'unsupported';
  useEffect(() => { if (refused) setJoint(undefined); }, [refused]);
  useLayoutEffect(() => {
    onOverview?.(ready ? report : null);
    return () => onOverview?.(null);
  }, [ready, report, onOverview]);
  const canAnalyze = workspaceAllows !== false && !standalone && report?.canManage && report.canAnalyze && typeof window.studio.analyzeTeamCoordination === 'function'
    && typeof window.studio.teamManagerSettings === 'function';
  const canManage = workspaceAllows !== false && report?.canManage && typeof window.studio.saveTeamCoordination === 'function';

  useLayoutEffect(() => {
    onSaving?.(saving);
    return () => onSaving?.(false);
  }, [saving, onSaving]);
  useLayoutEffect(() => {
    onEditing(Boolean(draft));
    return () => onEditing(false);
  }, [Boolean(draft), onEditing]);
  useLayoutEffect(() => () => { reads.current++; writes.current++; analysis.current++; }, []);

  useEffect(() => {
    let active = true;
    let pending = false;
    let unsupported = false;
    if (offline) { setState('offline'); return; }
    setState('loading');
    async function read() {
      if (!active || pending || unsupported || writing.current || document.hidden) return;
      pending = true;
      const request = ++reads.current;
      try {
        const next = await window.studio.teamManagerCoordination({ workspaceId, projectId, expectedMemberId: memberId,
          ...(!review && typeof window.studio.changeTeamWorkArea === 'function' && { includeWorkAreas: true }) });
        if (!active || request !== reads.current) return;
        if (next.workspaceId !== workspaceId || next.projectId !== projectId) throw new Error('Invalid project');
        setReport(next); setState('ready');
        if (!next.canManage) { setDraft(null); setNotice(''); }
        if (!next.canManage || !next.canAnalyze) { analysis.current++; setAnalyzing(false); setResults(null); }
      } catch (reason) {
        if (!active || request !== reads.current) return;
        const missing = /HTTP (404|405|501)|unterstützt noch keine Agentenabsprachen/.test(String(reason));
        if (!missing && isOffline(reason)) { setState('offline'); return; }
        unsupported = true;
        analysis.current++;
        setReport(null); setDraft(null); setResults(null); setAnalyzing(false); setNotice('');
        setState(missing ? 'unsupported' : 'failed');
        if (managerAccessDenied(reason)) onAccessDenied();
      } finally { pending = false; }
    }
    void read();
    const timer = window.setInterval(read, 15_000);
    document.addEventListener('visibilitychange', read);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', read); };
  }, [workspaceId, projectId, memberId, offline, refresh, retry, onAccessDenied, !!review]);

  // A settings read is never a request to run the model.
  useEffect(() => {
    if (!expanded || !canAnalyze || !ready) { setSettings(null); return; }
    let live = true;
    let generation = 0;
    async function load() {
      const current = ++generation;
      setSettings(null);
      try {
        const profile = await window.studio.teamManagerSettings(workspaceId, memberId);
        if (live && current === generation && profile.workspaceId === workspaceId && profile.agentId
          && profile.agentEnabled !== false && (!profile.agentKind || isAdviceProgram(profile.agentKind)))
          setSettings(profile);
      } catch (reason) {
        if (live && current === generation && managerAccessDenied(reason)) onAccessDenied();
      }
    }
    function changed(event: Event) {
      if ((event as CustomEvent).detail?.workspaceId !== workspaceId) return;
      analysis.current++; setResults(null); setAnalyzing(false); void load();
    }
    void load();
    window.addEventListener('branchloom:team-manager-settings-changed', changed);
    return () => { live = false; window.removeEventListener('branchloom:team-manager-settings-changed', changed); };
  }, [workspaceId, memberId, canAnalyze, expanded, ready, onAccessDenied]);

  const cards = new Map(board.cards.map(card => [card.id, card]));
  const proposals = report ? proposalsFor(report, deviceSuggestions ?? results ?? [], cards, standalone) : [];
  const groups = report?.groups ?? [];
  const workAreas = areasForMember(ready ? report?.workAreas : undefined, { workspaceId, projectId, memberId });
  useAreaExpiry(workAreas);
  const hasAreas = workAreas?.lists.some(list => list.requests.length);
  const entries = [...proposals, ...groups];
  const row = draft?.item;
  const saved = row && 'groupId' in row ? row : null;
  const latest = saved ? groups.find(group => group.groupId === saved.groupId) :
    row && proposals.find(item => identity(item) === identity(row));
  const choices = (standalone || workflow) && canReorder && memberId ? directions(row, cards) : [];
  const existing = choices.find(({ before, after }) => after.runGate?.dependencies.some(d => d.prerequisiteCardId === before.id));
  const selection = choices.find(({ before, after }) => before.id === draft?.order?.before && after.id === draft.order.after);
  const orderChanged = draft?.order && (!selection || existing || full(selection));
  const orderLocked = board.queueState === 'running' || board.projectPauseState !== 'active';
  const conflict = Boolean(row && (orderChanged || !latest || identity(row) !== identity(latest) || unavailable(row, cards)
    || row.cardIds.some(id => row.expectedCards[id] !== latest.expectedCards[id])
    || ('source' in row && ('groupId' in latest || row.source !== latest.source || row.agreement !== latest.agreement
      || row.reason !== latest.reason || row.suggestedPredecessorId !== latest.suggestedPredecessorId))
    || (review && (!review.current || 'groupId' in latest || latest.source !== 'evidence' || latest.agreement !== row.agreement
      || latest.reason !== review.proposal.reason || row.cardIds.some(id => !cards.has(id) || cards.get(id)?.completedAt)))
    || (saved && 'groupId' in latest && (saved.revision !== latest.revision || saved.expectedMessages !== latest.expectedMessages))));
  const locked = Boolean(latest && running(latest, cards));
  const check = draft?.enabled ? draft.check : null;
  const unchanged = saved && !saved.stale && draft && saved.agreement === draft.agreement.trim()
    && JSON.stringify(saved.check ?? null) === JSON.stringify(check);
  const canSave = ready && canManage && !cardEditing && !saving && !locked && !conflict && !unchanged && draft
    && !(draft.order && orderLocked)
    && draft.agreement.trim() && draft.agreement.length <= TEAM_AGREEMENT_LIMIT && (!check || validManagerCheck(check, draft.item.cardIds));

  async function analyze() {
    if (!settings?.agentId || !ready || !canAnalyze || analyzing || draft || cardEditing) return;
    const request = ++analysis.current;
    setAnalyzing(true); setNotice('');
    try {
      const items = await window.studio.analyzeTeamCoordination({ ...scope,
        expectedManagerId: settings.agentId, expectedManagerRevision: settings.revision });
      if (request === analysis.current) setResults(items);
    } catch (reason) {
      if (request !== analysis.current) return;
      if (managerAccessDenied(reason)) { onAccessDenied(); return; }
      setNotice('Die KI-Analyse ist fehlgeschlagen. Prüfe das Managerprofil und die Verbindung.');
      setRetry(value => value + 1);
    } finally { if (request === analysis.current) setAnalyzing(false); }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSave || !draft || writing.current) return;
    const { cardIds, expectedCards } = draft.item;
    const cardId = cardIds[0]!;
    const order: TeamRunOrderChange | undefined = draft.order && selection && memberId ? {
      workspaceId, projectId, expectedMemberId: memberId, action: 'add', confirmed: true, mutationId: draft.order.mutationId,
      childCardId: selection.after.id, expectedChildRevision: selection.after.revision,
      prerequisiteCardId: selection.before.id, expectedPrerequisiteRevision: selection.before.revision,
    } : undefined;
    if (draft.order && !order) return;
    const request = ++writes.current;
    writing.current = true;
    review?.saving(true);
    reads.current++;
    setSaving(true); setNotice('');
    try {
      const next = await window.studio.saveTeamCoordination({ ...scope, cardId, cardIds, expectedCards,
        agreement: draft.agreement.trim(), groupId: saved?.groupId ?? null, expectedRevision: saved?.revision ?? 0,
        ...(saved || check || order ? { expectedMessages: saved?.expectedMessages ?? 0 } : {}),
        ...(check || saved?.check ? { check } : {}), ...(order ? { order } : {}) });
      if (request !== writes.current) return;
      if (next.workspaceId !== workspaceId || next.projectId !== projectId || next.cardId !== cardId || !next.group)
        throw new Error('Unconfirmed change');
      analysis.current++; setAnalyzing(false); setResults(null);
      setDraft(null); setReport(null); setState('loading'); setExpanded(startsOpen);
      onSaved(cardId);
    } catch (reason) {
      if (request !== writes.current) return;
      if (managerAccessDenied(reason)) { onAccessDenied(); return; }
      if (isOffline(reason)) setState('offline');
      setNotice(isOffline(reason) ? 'Bestätigung fehlt. Prüfe nach dem Verbinden den aktuellen Stand.'
        : String(reason).includes(TEAM_BASE_GROUPED) ? 'Eine der Karten hat eine eigene Basis. In einer Absprache starten alle Karten vom selben Stand.'
        : order && String(reason).includes(TEAM_ORDER_CYCLE) ? 'Diese Reihenfolge würde einen Kreis bilden. Prüfe die Vorgänger beider Karten.'
        : order && String(reason).includes(TEAM_ORDER_LOCKED) ? 'Die Reihenfolge ist durch einen Lauf gesperrt. Prüfe den aktuellen Stand.'
        : /vertrauliche Angaben|sensitive content/.test(String(reason)) ? 'Entferne vertrauliche Angaben vor dem Teilen.'
        : 'Änderung nicht bestätigt. Prüfe die beteiligten Karten und die aktuelle Absprache.');
    } finally {
      if (request === writes.current) {
        writing.current = false; review?.saving(false); setSaving(false); setRetry(value => value + 1);
      }
    }
  }

  function showItem(item: Item) {
    const group = 'groupId' in item ? item : null;
    const stale = unavailable(item, cards) || group?.stale;
    const busy = running(item, cards);
    const issue = ready && group && !stale && !busy ? jointDiscrepancy(group, cards, language) : undefined;
    const matching = group?.check && group.cardIds.every(id =>
      group.runs.some(run => run.cardId === id && run.state === 'finished' && run.digest));
    const stateLabel = !ready ? t('Letzter Stand') : stale ? t('Erneut prüfen') :
      group && (group.combinedTest ? group.combinedTest.state === 'passed' ? t('Gemeinsamer Test bestanden') : t('Gemeinsamer Test fehlgeschlagen')
        : group.state === 'passed' && !matching ? t('Prüfbeleg fehlt') : hiddenResults(group) ? t('Läufe beendet') :
          group.state === 'passed' && group.check?.point ? t('Maße stimmen überein') : t(status[group.state]));
    const suggestion = 'source' in item && item.source === 'manager' && item.suggestedPredecessorId;
    const advised = suggestion && directions(item, cards).find(pair => pair.before.id === suggestion);
    const fixed = advised && directions(item, cards).some(pair =>
      pair.after.runGate?.dependencies.some(link => link.prerequisiteCardId === pair.before.id));
    const related = advised && report?.proposals.find(p => identity(p) === identity(item) && !unavailable(p, cards));
    const technical = group && expanded && ready && canManage && readsCode && !cardEditing && !stale &&
      board.projectPauseState === 'active' && testedDetail(group);
    const inspect = group?.cardIds.find(id => cards.has(id));
    return <li key={group?.groupId ?? identity(item)}>
      <div className="manager-row">
        <div>
          <div className="manager-card-links">{item.cardIds.map(id => onOpenCard && ready && !cardEditing && cards.has(id)
            ? <button className="manager-card-link" key={id} type="button" onClick={() => onOpenCard(id)}
              aria-label={`${t('Karte „{0}“ öffnen', label(t, id, cards))} · #${id.slice(0, 6)}`}>
              <span>{label(t, id, cards)}</span><ArrowUpRight size={14} aria-hidden="true" />
            </button> : <strong key={id}>{label(t, id, cards)}</strong>)}</div>
          <small>{'source' in item ? item.source === 'manager' ? t('KI-Vorschlag') : t('Automatisch erkannt') : issue?.title ?? stateLabel}</small>
        </div>
        <div className="manager-actions">
          {issue && group && typeof window.studio.teamJointOverview === 'function' &&
            <button type="button" className="text-button" disabled={cardEditing} aria-haspopup="dialog"
              onClick={() => setJoint(group.groupId)}>{jointLabels(language).open}</button>}
          {inspect && !standalone && <button className="text-button" type="button" disabled={cardEditing || !ready}
            onClick={() => { onSelect(inspect); setExpanded(false); }}>{t('Verlauf')}</button>}
          {canManage && (!group || (readsCode && item.cardIds.length === 2)) &&
            <button type="button" className="secondary-button small" disabled={!ready || cardEditing || busy || unavailable(item, cards)}
              onClick={() => { setNotice(''); setDraft(startEdit(t, item)); }}>
              {group ? group.check ? t(group.check.point ? 'Anschluss ändern' : 'Feldprüfung ändern') : t('Feldprüfung einrichten') : t('Vorschlag prüfen')}
            </button>}
        </div>
      </div>
      {'reason' in item ? <>
        <p>{t.message(related ? related.reason : item.reason)}</p>
        {advised && !fixed && !full(advised) && <p>{t('Vorschlag für den Start')}&ensp;
          {t.rich('{0} vor {1}', <bdi>{cardName(advised.before, advised.after)}</bdi>, <bdi>{cardName(advised.after, advised.before)}</bdi>)}
        </p>}
      </> : <GroupEvidence group={item} cards={cards} issue={issue} readsCode={readsCode} />}
      {group && technical && <TechnicalDecision key={JSON.stringify(technical)} detail={technical}
        scope={{ workspaceId, projectId, memberId }} areas={group.cardIds.map(id => cards.get(id)?.planningArea ?? '')}
        reload={() => setRetry(value => value + 1)} />}
      {group?.conflict && ready && readsCode && !stale && <TeamConflictComparison
        key={JSON.stringify([group.conflict.stamp, group.conflict.questionId, group.conflict.state])}
        groupId={group.groupId} conflict={group.conflict} point={group.check?.kind === 'join-point'} tested={group.combinedTest?.state}
        scope={{ workspaceId, projectId, memberId }} lead={!!canManage} disabled={!!cardEditing}
        name={id => label(t, id, cards)} reload={() => setRetry(value => value + 1)} />}
      {group && ready && <TeamManagerNextStep group={group} cards={board.cards}
        onOpenCard={!cardEditing ? onOpenCard : undefined} />}
      {busy && canManage && <p>{t('Änderungen sind nach dem Lauf möglich.')}</p>}
    </li>;
  }

  if (review && (!draft || state === 'unsupported')) return <p role="status">{t('Die Absprache ist nicht mehr verfügbar. Prüfe deinen Zugriff und die beteiligten Karten.')}</p>;
  if (state === 'unsupported') return null;
  const summary = !ready ? state === 'offline' || offline ? t('Offline') : state === 'failed' ? t('Nicht verfügbar') : t('Wird geladen…')
    : draft ? t('Entwurf') : !entries.length ? hasAreas ? areaText(language)('title') : t('Keine Beziehungen erkannt')
    : [proposals.length && t('{0} {0|Vorschlag|Vorschläge}', proposals.length),
      groups.length && t('{0} {0|Absprache|Absprachen}', groups.length)].filter(Boolean).join(' · ');
  return <section className="team-manager-coordination" aria-label={standalone ? t('Kartenabsprachen') : t('Team-Manager')}>
    {joint && !refused && <TeamJointReview workspaceId={workspaceId} projectId={projectId}
      memberId={memberId} members={null} board={board} groupId={joint} onCard={onOpenCard}
      close={() => { setJoint(undefined); setRetry(current => current + 1); }} />}
    <button className="manager-toggle" type="button" aria-expanded={expanded} aria-controls={panelId}
      disabled={Boolean(draft)} onClick={() => setExpanded(!expanded)}>
      <ChevronRight size={14} aria-hidden="true" /><Network size={16} aria-hidden="true" />{standalone ? t('Kartenabsprachen') : t('Team-Manager')}
      <span>{summary}</span>
    </button>
    <div id={panelId} hidden={!expanded}>
      {state === 'offline' && !offline && <p role="status">{t('Offline. Zuletzt geladener Stand.')}</p>}
      {state === 'failed' && <p role="alert">{t('Übersicht nicht verfügbar. Prüfe die Verbindung und die Teamserver-Version.')}</p>}
      {notice && <p role="alert">{t.message(notice)}</p>}
      {draft ? <form className="manager-agreement" onSubmit={submit}>
        <strong>{draft.item.cardIds.map(id => label(t, id, cards)).join(' · ')}</strong>
        <fieldset disabled={saving}>
          <label>{t('Absprache für die Agenten')}
            <textarea required rows={3} maxLength={TEAM_AGREEMENT_LIMIT} value={draft.agreement}
              onChange={event => {
                const agreement = event.currentTarget.value;
                setDraft(current => current ? { ...current, agreement } : null);
              }} />
          </label>
          {!!choices.length && !conflict && <OrderChoice draft={draft} choices={choices} existing={existing}
            update={setDraft} disabled={!ready || locked || orderLocked || cardEditing} />}
          {!!choices.length && !existing && orderLocked && <p role="status">{t('Die Reihenfolge lässt sich erst bei aktivem Projekt und ruhender Warteschlange festlegen.')}</p>}
          {readsCode && draft.item.cardIds.length === 2 && <CheckEditor draft={draft} cards={cards} update={setDraft} />}
          <p>{t('Die Agenten erhalten die Absprache und dürfen Fragen, Antworten und Hinweise austauschen. Es startet kein Lauf.')}</p>
          {saved && <p className="manager-wait">{t('Die Bestätigung erstellt eine neue Version. Bisherige Meldungen und offene Fragen entfallen.')}</p>}
        </fieldset>
        {review && state === 'loading' ? <p role="status">{t('Kartenstand wird geprüft …')}</p> : conflict ? <p role="alert">{t('Der Teamstand hat sich geändert. Kopiere bei Bedarf deinen Text und prüfe den aktuellen Stand vor einer neuen Bestätigung.')}</p>
          : locked && <p role="status">{t('Warte auf das Ende der beteiligten Läufe.')}</p>}
        <div className="manager-actions">
          <button type="submit" className="secondary-button small" disabled={!canSave}>{saving ? t('Speichert…')
            : draft.order ? t('Absprache und Reihenfolge bestätigen') : t('Absprache bestätigen')}</button>
          <button type="button" className="text-button" disabled={saving} onClick={() => { setDraft(null); setNotice(''); review?.cancel(); }}>{t('Abbrechen')}</button>
        </div>
      </form> : <>
        {settings && canAnalyze && <div className="manager-ai">
          <span><AgentIdentity agentId={settings.agentId} name={settings.agentName} kind={settings.agentKind} role="management" />
            {' · '}{t('Einmalige Analyse der Teamkarten, kann Kosten verursachen.')}</span>
          <button className="text-button" type="button" disabled={!ready || cardEditing || analyzing}
            onClick={analyze}>{analyzing ? t('Analysiert…') : t('KI-Vorschläge anfordern')}</button>
        </div>}
        {results && !analyzing && !proposals.some(item => item.source === 'manager') && <p role="status">{t('Keine zusätzlichen KI-Vorschläge.')}</p>}
        {cardEditing && !standalone && !workflow && <p>{t('Beende zuerst die Bearbeitung der Karte.')}</p>}
        {workAreas && hasAreas && <TeamAreaPanel data={workAreas} board={board}
          manage={workspaceAllows !== false && !!report?.canManage} request={workspaceAllows === false ? false : undefined} language={language}
          disabled={cardEditing || saving || analyzing || workspaceAllows === false} openCard={onOpenCard}
          changed={(_next, message) => { setNotice(message); setRetry(current => current + 1); }} />}
        {report && !hasAreas && !entries.length && workflow && <p>{t('Keine Absprachen oder Vorschläge für diese Karten.')}</p>}
        {report && !hasAreas && !entries.length && !workflow && <p>{standalone ? t('In Memory kannst du Karten selbst verbinden.') : t('Du kannst Karten unten selbst über eine Absprache verbinden.')}</p>}
        {report?.truncated && <p>{t('Die Übersicht zeigt einen Ausschnitt des Projekts.')}</p>}
        {entries.length > 0 && <ul className="manager-items">{(more ? entries : entries.slice(0, 3)).map(showItem)}</ul>}
        {entries.length > 3 && <button className="text-button" type="button" aria-expanded={more}
          onClick={() => setMore(!more)}>{more ? t('Weniger anzeigen') : t('Alle {0} anzeigen', entries.length)}</button>}
      </>}
    </div>
  </section>;
}
