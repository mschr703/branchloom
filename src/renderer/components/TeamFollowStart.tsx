import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowUpRight, ChevronRight, Square } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { FollowActivity, FollowProject as Project, FollowScope, FollowView } from '../../shared/team-follow';
import { FOLLOW_MINUTES } from '../../shared/team-follow-start';
import type { AgentPreset } from '../../shared/types';
import { useJointText, type JointPhrase, type JointText } from './joint-phrases-language';
import './team-follow-start.css';

type Card = CollaborativeTeamBoard['cards'][number];
type Props = Project & {
  card: Card; cards: Card[]; profile?: AgentPreset; hasCheckout: boolean;
  offline: boolean; paused: boolean; modelOverride: string; /** A follow-up start cannot set a level. */ effort?: string; canStartAgent?: boolean;
};
type NoticeProps = Project & { cards?: Card[]; onOpenCard: (id: string) => void };
const activityChanged = 'branchloom:team-follow-activity';
const localLabel = {
  waiting: 'Wartet auf Übergabe', dispatching: 'Start wird vorbereitet', running: 'Läuft auf diesem Gerät',
  reporting: 'Abschluss wird gemeldet', stopping: 'Stopp angefordert', stopped: 'Lokal gestoppt',
  failed: 'Folgestart fehlgeschlagen', succeeded: 'Erfolg gemeldet', unconfirmed: 'Rückmeldung unbestätigt',
} as const satisfies Record<string, JointPhrase>;
const serverLabel = {
  available: 'Aus', waiting: 'Wartet auf Übergabe', ready: 'Übergabe bestätigt', reserved: 'Start reserviert',
  running: 'Läuft', spent: 'Freigabe verbraucht', stopped: 'Freigabe aufgehoben', expired: 'Abgelaufen', stale: 'Stand geändert',
} as const satisfies Record<string, JointPhrase>;
const active = (local: FollowActivity | null) => local && ['waiting', 'dispatching', 'running', 'reporting', 'stopping'].includes(local.phase);
const canInterrupt = (local: FollowActivity) => ['waiting', 'dispatching', 'running'].includes(local.phase);
const clock = (t: JointText, ms: number) => t.date(ms, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const inScope = (item: FollowScope, scope: Project | FollowScope) => item.workspaceId === scope.workspaceId &&
  item.projectId === scope.projectId && item.memberId === scope.memberId && (!('cardId' in scope) || item.cardId === scope.cardId);

// One local pilot per device. Keep its verified activity only while this project is mounted.
// Subscribers render the receipt directly and never trigger a reciprocal server read.
type Channel = { local: FollowActivity | null; version: number; listeners: Set<() => void> };
const channels = new Map<string, Channel>();
const projectKey = (scope: Project) => JSON.stringify([scope.workspaceId, scope.projectId, scope.memberId]);
const phaseOrder = { waiting: 0, dispatching: 1, running: 2, reporting: 3, stopping: 3,
  failed: 4, succeeded: 4, stopped: 4, unconfirmed: 4 };
let requestId = 0;

function useLocalActivity(scope: Project | FollowScope) {
  const key = projectKey(scope);
  const subscribe = useCallback((listener: () => void) => {
    const channel: Channel = channels.get(key) ?? { local: null, version: 0, listeners: new Set() };
    channels.set(key, channel);
    channel.listeners.add(listener);
    return () => {
      channel.listeners.delete(listener);
      if (!channel.listeners.size) channels.delete(key);
    };
  }, [key]);
  const local = useSyncExternalStore(subscribe, () => channels.get(key)?.local ?? null);
  return local && inScope(local, scope) ? local : null;
}

function publish(scope: Project | FollowScope, next: FollowActivity | null, version: number) {
  const channel = channels.get(projectKey(scope));
  if (!channel || (next && !inScope(next, scope))) return;
  const last = channel.local;
  if (!next && 'cardId' in scope && last?.cardId !== scope.cardId) return;
  // An older request may have sampled the pilot later, after its network round trip.
  if (next && last && next.permitId === last.permitId) {
    if (next.cardId !== last.cardId || (last.runId && next.runId && next.runId !== last.runId)
      || phaseOrder[next.phase] < phaseOrder[last.phase]
      || (version < channel.version && phaseOrder[next.phase] === phaseOrder[last.phase])) return;
  } else if (version < channel.version) return;
  channel.version = Math.max(channel.version, version);
  channel.local = next;
  for (const listener of channel.listeners) listener();
}

/** Polling only observes. In particular, reconnecting never grants a permit or retries a launch. */
function useFollow(scope: Project | FollowScope, offline: boolean, saving = false) {
  const localActivity = useLocalActivity(scope);
  const [status, setStatus] = useState<FollowView['status']>(null);
  const [failed, setFailed] = useState(false);
  const submitted = useRef(false);
  useEffect(() => {
    if (offline) setStatus(null);
    if (saving) { submitted.current = true; return; }
    const { workspaceId, projectId, memberId } = scope;
    const local = () => window.studio.teamFollowActivity({ workspaceId, projectId, memberId });
    let disposed = false, reading = false, queued = false;
    async function read() {
      if (reading) { queued = true; return; }
      reading = true;
      const version = ++requestId;
      try {
        const next = 'cardId' in scope && !offline ? await window.studio.teamFollowView(scope)
          : { status: null, local: await local() };
        if (!disposed) {
          setStatus(next.status); setFailed(false);
          publish(scope, next.local, version);
        }
      } catch {
        if (disposed) return;
        setFailed(true);
        // Even when the server is unreachable, keep a known local stop within reach.
        if ('cardId' in scope && !offline) {
          try {
            const activity = await local();
            if (!disposed) publish(scope, activity, version);
          } catch { /* Keep the last local receipt. */ }
        }
      } finally {
        reading = false;
        if (queued && !disposed) { queued = false; void read(); }
      }
    }
    const refresh = () => { if (!document.hidden) void read(); };
    if (!submitted.current || offline) void read();
    submitted.current = false;
    const timer = setInterval(refresh, 'cardId' in scope ? 5_000 : 2_500);
    document.addEventListener('visibilitychange', refresh);
    if (!('cardId' in scope)) window.addEventListener(activityChanged, refresh);
    return () => {
      disposed = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener(activityChanged, refresh);
    };
  }, [scope, offline, saving]);
  return {
    setView(next: FollowView) { setStatus(next.status); publish(scope, next.local, ++requestId); },
    failed,
    status: !offline && !failed && status && inScope(status, scope) ? status : null,
    local: localActivity,
  };
}

function Stop({ scope, permitId, revoke = false }: { scope: FollowScope; permitId: string; revoke?: boolean }) {
  const t = useJointText();
  const [state, setState] = useState<'idle' | 'pending' | 'requested' | 'failed'>('idle');
  const busy = useRef(false);
  async function stop() {
    if (busy.current) return;
    busy.current = true;
    setState('pending');
    const { workspaceId, projectId, memberId, cardId } = scope;
    try {
      if (await window.studio.stopTeamFollow({ workspaceId, projectId, memberId, cardId, permitId })) {
        setState('requested');
        window.dispatchEvent(new Event(activityChanged));
        return;
      }
    } catch { /* Never display a local path or raw transport error. */ }
    busy.current = false;
    setState('failed');
  }
  return <>
    <button className="text-button team-follow-stop" type="button" onClick={() => void stop()}
      disabled={state === 'pending' || state === 'requested'}>
      <Square size={13} aria-hidden="true" />{state === 'requested' ? t('Stopp angefordert') :
        revoke ? t('Freigabe aufheben') : t('Folgestart stoppen')}
    </button>
    {state === 'failed' && <span role="alert">{t('Stopp ist nicht bestätigt. Prüfe den Lauf und versuche es erneut.')}</span>}
  </>;
}

function Deadline({ expiresAt, serverTime }: { expiresAt: string; serverTime?: string }) {
  const t = useJointText();
  const end = Date.parse(expiresAt);
  if (!Number.isFinite(end)) return null;
  const left = serverTime ? Math.ceil((end - Date.parse(serverTime)) / 60_000) : null;
  return <span className="team-follow-time">{t.rich('Bis {0}', <time dateTime={expiresAt}>{t('{0} Uhr', clock(t, end))}</time>)}
    {left !== null && Number.isFinite(left) && (left > 0 ? ` · ${t('noch bis zu {0} Min.', left)}` : ` · ${t('Frist erreicht')}`)}</span>;
}

export function TeamFollowNotice(props: NoticeProps) {
  if (typeof window.studio?.teamFollowActivity !== 'function' || typeof window.studio.stopTeamFollow !== 'function') return null;
  return <Notice key={[props.workspaceId, props.projectId, props.memberId].join('/')} {...props} />;
}

function Notice({ workspaceId, projectId, memberId, onOpenCard, cards }: NoticeProps) {
  const t = useJointText();
  const scope = useMemo(() => ({ workspaceId, projectId, memberId }), [workspaceId, projectId, memberId]);
  const { local, failed } = useFollow(scope, true);
  const card = local && cards?.find(card => card.id === local.cardId);
  const run = card?.memberRun;
  // A board change is a reason to check the device once, never evidence of a local launch.
  const wake = local && (local.phase === 'waiting' || local.phase === 'dispatching') && run?.actorId === memberId
    && (!local.runId || local.runId === run.runId) ? [local.permitId, run.runId, run.state].join('/') : null;
  useEffect(() => { if (wake) window.dispatchEvent(new Event(activityChanged)); }, [wake]);
  if (!local || !active(local)) return null;
  const title = card?.title || t('Karte {0}', '#' + local.cardId.slice(0, 6));
  return <section className="team-follow-notice" aria-label={t('Folgestart auf diesem Gerät')}>
    <span role="status"><strong>{t('Folgestart')}</strong> · {failed ? t('Stand unbestätigt') : t(localLabel[local.phase])}</span>
    <Deadline expiresAt={local.expiresAt} />
    <button className="text-button team-follow-open" type="button" onClick={() => onOpenCard(local.cardId)} title={title}>
      {t.rich('{0} öffnen', <bdi>{title}</bdi>)} <ArrowUpRight size={14} aria-hidden="true" />
    </button>
    {canInterrupt(local) && <Stop key={local.permitId} scope={local} permitId={local.permitId} />}
  </section>;
}

export function TeamFollowStart(props: Props) {
  const { card, cards, workspaceId, projectId, memberId } = props;
  if (typeof window.studio?.teamFollowView !== 'function' || typeof window.studio.teamFollowActivity !== 'function' ||
    typeof window.studio.startTeamFollow !== 'function' || typeof window.studio.stopTeamFollow !== 'function' ||
    !card.coordination || card.runGate?.cardId !== card.id || card.runGate.dependencies.length !== 1) return null;
  const sourceId = card.runGate.dependencies[0]!.prerequisiteCardId;
  const source = cards.find(c => c.id === sourceId);
  if (!source || source.id === card.id || source.coordination?.id !== card.coordination.id) return null;
  return <Control key={[workspaceId, projectId, memberId, card.id, source.id, card.coordination.id].join('/')}
    {...props} source={source} />;
}

function standardProfile(profile?: AgentPreset) {
  return profile?.enabled && profile.kind === 'codex' && /(?:^|[\\/])codex(?:\.exe|\.cmd)?$/i.test(profile.command) &&
    profile.args.every(arg => arg === '--ignore-user-config' || arg === '--skip-git-repo-check') &&
    (profile.model === null || /^[a-z0-9][\w.-]{0,127}$/i.test(profile.model));
}

function Control({ workspaceId, projectId, memberId, card, source, profile, modelOverride, effort, hasCheckout,
  paused, offline, canStartAgent = true }: Props & { source: Card }) {
  const t = useJointText();
  const cardId = card.id;
  const scope = useMemo(() => ({ workspaceId, projectId, memberId, cardId }), [workspaceId, projectId, memberId, cardId]);
  const [minutes, setMinutes] = useState(5);
  const [saving, setSaving] = useState(false);
  const [uncertain, setUncertain] = useState('');
  const submitting = useRef(false);
  const { status, local, failed, setView } = useFollow(scope, offline, saving);
  const current = status && status.groupId === card.coordination!.id && status.sourceCardId === source.id ? status : null;
  const remoteActive = current && (current.canStop || ['waiting', 'ready', 'reserved', 'running'].includes(current.phase));
  const localActive = active(local) ? local : null;
  const permit = localActive ? (canInterrupt(localActive) ? localActive.permitId : null)
    : remoteActive && current.canStop ? current.permitId : null;
  const sourceRun = source.memberRun;
  const available = canStartAgent && current?.phase === 'available' && current.mine && !current.permitId && !localActive &&
    (!card.assigneeMemberId || card.assigneeMemberId === memberId) && !card.coordination!.openQuestions &&
    !source.coordination!.openQuestions && !card.memberRun && !card.runningSince &&
    !card.completedAt && !source.completedAt && sourceRun?.state === 'running' && !sourceRun.stopRequestedAt &&
    current.sourceId === sourceRun.runId && current.sourceRevision === source.revision && current.cardRevision === card.revision;
  const model = modelOverride.trim();
  const problem = paused ? t('Das Projekt ist angehalten.') : !hasCheckout ? t('Wähle zuerst deine lokale Git-Kopie.') :
    !standardProfile(profile) ? t('Wähle ein aktives Codex-CLI-Standardprofil ohne eigene Startoptionen.') :
      model && !/^[a-z0-9][a-z0-9._-]{0,95}$/i.test(model) ? t('Prüfe die Modellkennung für Codex.') :
        effort ? t('Ein Folgestart kann keine Denkstufe setzen. Stelle sie für diesen Lauf auf den Standard der CLI oder starte selbst.') : '';
  async function authorize() {
    if (!current || !available || problem || !profile || submitting.current || uncertain === current.sourceId) return;
    submitting.current = true;
    setSaving(true);
    try {
      setView(await window.studio.startTeamFollow({ ...scope, seal: current.seal, sourceId: current.sourceId,
        profile, ...(model ? { model } : {}), minutes, confirmed: true }));
    } catch {
      setUncertain(current.sourceId);
      window.dispatchEvent(new Event(activityChanged));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  if (localActive || remoteActive) {
    const server = !localActive || current?.permitId === localActive.permitId ? current : null;
    const end = server?.expiresAt ?? localActive?.expiresAt;
    const here = localActive || (local?.permitId === server?.permitId ? local : null);
    const detached = server?.mine && !here;
    const waiting = server?.phase === 'waiting' || server?.phase === 'ready';
    const pending = server?.phase === 'running' && server.discussionPending && server.runId
      && (!here || (here.phase === 'running' && (!here.runId || here.runId === server.runId)))
      && (!card.memberRun || card.memberRun.runId === server.runId);
    return <section className="team-follow-start team-follow-active" aria-label={t('Automatischer Folgestart')}>
      <span role="status"><strong>{t('Folgestart')}</strong> · {here ? t(localLabel[here.phase]) :
        detached && waiting ? t('Nur am Server freigegeben') : t(serverLabel[current!.phase])}
        {server && !server.mine && ` · ${t('Anderes Gerät')}`}</span>
      {end && <Deadline expiresAt={end} serverTime={server?.serverTime} />}
      {pending && <span role="status" className="team-follow-discussion">{t('Vor der Erfolgsmeldung müssen alle Fragen beantwortet sein. Der Agent muss die Antworten auf seine eigenen Fragen abrufen.')}</span>}
      {detached && <span>{waiting ? t('Dieses Gerät wartet nicht mehr auf die Übergabe.')
        : t('Der Lauf ist auf diesem Gerät unbestätigt. Prüfe den letzten Bericht.')} {t('Nach einem Neustart startet Branchloom den Lauf nicht erneut.')}</span>}
      {(offline || failed) && <span>{t('Serverstand unbestätigt')}</span>}
      {permit && <Stop key={permit} scope={scope} permitId={permit} revoke={!localActive && waiting} />}
    </section>;
  }
  if (uncertain && (!current || current.sourceId === uncertain && available))
    return <p role="alert" className="team-follow-start">{t('Freigabe unbestätigt. Prüfe den Lauf im Board. Es gibt keinen automatischen Neuversuch.')}</p>;
  if (!available || !current) {
    const here = local && (!current || local.permitId === current.permitId);
    const label = here ? t(localLabel[local.phase]) : current && current.phase !== 'available' ? t(serverLabel[current.phase]) : null;
    return label ? <p role="status" className="team-follow-start">{t('Folgestart')} · {label}{!here && current?.phase === 'stopped' && current.runId && `. ${t('Der Abschluss des Laufs ist noch nicht bestätigt.')}`}
    </p> : null;
  }
  const preview = JSON.stringify([current.seal, current.sourceId, current.revision, current.baseCommit, current.baseRevision,
    source.title, card.title, source.revision, card.revision, profile, model, paused, hasCheckout]);
  const until = Date.parse(current.serverTime) + minutes * 60_000;
  return <details key={preview} className="team-follow-start">
    <summary><ChevronRight size={14} aria-hidden="true" />{t('Automatischer Folgestart')}<span>{t('Aus')}</span></summary>
    <div>
      <p>{t.rich('Nach der Erfolgsmeldung und einer aktuellen Übergabenotiz von {0} (Lauf #{1}) startet {2} einmal auf diesem Gerät. Die Absprache muss unverändert sein.', <bdi>{source.title}</bdi>, current.sourceId.slice(0, 8), <bdi>{card.title}</bdi>)}</p>
      {problem || !profile ? <p role="status">{problem}</p> : <>
        <dl>
          <dt>{t('Git-Basis')}</dt><dd>{t.rich('Eigene Arbeitskopie ab {0}', <code title={current.baseCommit}>{current.baseCommit.slice(0, 12)}</code>)}</dd>
          <dt>{t('Codex-Profil')}</dt><dd><bdi>{profile.name}</bdi></dd>
          <dt>{t('Modell')}</dt><dd><bdi>{model || profile.model || t('CLI-Standard')}</bdi></dd>
        </dl>
        <label>{t('Zeitlimit')}
          <select value={minutes} onChange={event => setMinutes(Number(event.target.value))} disabled={saving}>
            {FOLLOW_MINUTES.map(m => <option key={m} value={m}>{t('{0} Min.', m)}</option>)}
          </select>
          <span>{Number.isFinite(until) ? t('Warten und Lauf bis ca. {0} Uhr', clock(t, until)) : t('Warten und Lauf')}</span>
        </label>
        <p>{t('Der Lauf nutzt dein Codex-Kontingent und kann Kosten verursachen. Branchloom erstellt keinen Commit und übernimmt keine Dateien. Nach Ausfall oder Neustart gibt es keinen automatischen Neuversuch.')}</p>
        <button type="button" className="secondary-button small team-follow-authorize" disabled={saving}
          onClick={() => void authorize()}>{saving ? t('Freigabe wird geprüft …') : t('Einmal auf diesem Gerät freigeben')}</button>
      </>}
    </div>
  </details>;
}
