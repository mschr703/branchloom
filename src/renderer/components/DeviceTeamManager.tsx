import { useUiLanguage } from '../ui-language';
import { teamManagerText } from './team-manager-language';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, LockKeyhole, Square } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { deviceManagerErrors as codes } from '../../shared/device-manager';
import type { DeviceManagerAnswer, DeviceManagerPreview, DeviceManagerScope, DeviceManagerSettings } from '../../shared/device-manager';
import { memberRunFreshness } from '../../shared/member-run-freshness';
import { AgentIdentity } from './AgentIdentity';
import { ModelAnswerText } from './ModelAnswerText';
import { MemberAgentProfile } from './MemberAgentProfile';
import { TeamManagerCoordination } from './TeamManagerCoordination';
import './device-team-manager.css';

interface Props extends DeviceManagerScope {
  board: CollaborativeTeamBoard;
  profileOnly?: boolean;
  initialQuestion?: string;
  onPrepareReply?: (answer: string) => void;
  offline?: boolean;
  onEditing?: (editing: boolean) => void;
  onOpenCard?: (id: string) => void;
}

function safeCode(reason: unknown) {
  return Object.values(codes).find(code => String(reason).includes(code)) ?? codes.unavailable;
}

// Observation times and presence are refreshed independently of card facts.
function fingerprint(board: CollaborativeTeamBoard) {
  return JSON.stringify([board.truncated, board.projectPauseState, board.columns.map(c => [c.id, c.name]),
    board.cards.map(c => [c.id, c.revision, c.title, c.columnId, c.completedAt, c.coordination?.id,
      c.coordination?.openQuestions, c.memberRun?.runId, c.memberRun?.state, c.memberRun?.stopRequestedAt,
      c.assigneeMemberId, c.runningSince, c.memberRun && memberRunFreshness(c.memberRun.state, c.memberRun.updatedAt, board.observedAt)])]);
}
function same(scope: DeviceManagerScope, value: DeviceManagerScope) {
  return value.workspaceId === scope.workspaceId && value.projectId === scope.projectId && value.memberId === scope.memberId;
}
function Projection({ preview }: { preview: DeviceManagerPreview }) {
  const t = teamManagerText[useUiLanguage()];
  return <div className="device-manager-preview">
    <strong>{t.preview} {!preview.cards.length ? t.questionOnly : preview.cards.length === 1 ? t.oneCard : preview.cards.length + ' ' + t.cards}</strong>
    <p className="device-manager-question">{preview.question}</p>
    {preview.truncated && <p role="status">{t.partial}</p>}
    {preview.cards.length > 0 && <ol tabIndex={0} aria-label={t.cardsFor}>
      {preview.cards.map(card => <li key={card.number}>
        <span>#{card.number}</span><bdi>{card.title}</bdi>
        <span>{card.column} · {card.activity} · {card.linked ? t.linked : t.noLink}</span>
      </li>)}
    </ol>}
    <p>{preview.cards.length ? t.payload : t.payloadQuestion} {t.warning}</p>
  </div>;
}

export function DeviceTeamManager(props: Props) {
  const t = teamManagerText[useUiLanguage()];
  if (props.board.projectPauseState !== 'active') return <p className="team-workspace-muted" role="status">
    {t.paused}
  </p>;
  return <Manager key={JSON.stringify([props.workspaceId, props.projectId, props.memberId])} {...props} />;
}

function Manager({ workspaceId, projectId, memberId, board, profileOnly, initialQuestion, onPrepareReply, onOpenCard, onEditing, offline = false }: Props) {
  const t = teamManagerText[useUiLanguage()];
  const messages: Record<typeof codes[keyof typeof codes], string> = {
    [codes.denied]: t.denied,
    [codes.changed]: t.changed,
    [codes.input]: t.input,
    [codes.limit]: t.limit,
    [codes.cancelled]: t.cancelled,
    [codes.timeout]: t.timeout,
    [codes.busy]: t.busy,
    [codes.empty]: t.empty,
    [codes.profile]: t.profile,
    [codes.invalidAnswer]: t.invalidAnswer,
    [codes.unavailable]: t.unavailable,
    [codes.stop]: t.stopError,
    [codes.cleanup]: t.cleanup,
  };
  const scope = useMemo(() => ({ workspaceId, projectId, memberId }), [workspaceId, projectId, memberId]);
  const [settings, setSettings] = useState<DeviceManagerSettings | null>(null);
  const [agentId, setAgentId] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState<'load' | 'save' | 'preview' | 'run' | 'stop' | null>('load');
  const [question, setQuestion] = useState(initialQuestion ?? (board.cards.length ? 'Welche Karten hängen zusammen und was fehlt noch?' : ''));
  const [projection, setProjection] = useState<DeviceManagerPreview | null>(null);
  const [answer, setAnswer] = useState<DeviceManagerAnswer | null>(null);
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(false);
  useLayoutEffect(() => {
    onEditing?.(editing);
    return () => onEditing?.(false);
  }, [editing, onEditing]);
  const [changed, setChanged] = useState(false);
  const [retry, setRetry] = useState(0);
  const version = fingerprint(board);
  const current = useRef(version);
  const generation = useRef(0);
  const running = useRef(false);
  const pendingProfile = useRef<(DeviceManagerSettings['profiles'][number] & { revision: number }) | null>(null);
  const profileChoice = useRef<HTMLSelectElement>(null);
  const focusProfile = useRef(false);
  const questionBox = useRef<HTMLTextAreaElement>(null);
  const previewPanel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (projection) previewPanel.current?.focus(); }, [projection]);
  useLayoutEffect(() => {
    if (!busy && focusProfile.current) { focusProfile.current = false; profileChoice.current?.focus(); }
  }, [busy, agentId]);
  const dirty = Boolean(settings && agentId !== (settings.agentId ?? ''));
  const selected = settings?.profiles.find(p => p.id === agentId);
  const available = selected && !choosing && !dirty && settings;
  const blocked = Boolean(busy || editing || offline);
  const quota = settings && settings.attempts >= settings.limit;
  const clear = useCallback(() => {
    setProjection(null); setAnswer(null); setChanged(false); setNotice('');
  }, []);
  const cancel = useCallback(() => {
    generation.current++;
    if (running.current) void window.studio.stopDeviceManager(scope).catch(() => undefined);
    running.current = false;
  }, [scope]);
  const denied = useCallback(() => {
    cancel(); clear(); setSettings(null); setQuestion(''); setBusy(null); setNotice(messages[codes.denied]);
  }, [cancel, clear]);

  useLayoutEffect(() => cancel, [cancel]);
  useLayoutEffect(() => {
    if (version === current.current) return;
    current.current = version;
    if (projection || answer) {
      setProjection(null); setAnswer(null); setChanged(true);
    }
  }, [version, projection, answer]);

  const acceptSettings = useCallback((next: DeviceManagerSettings) => {
    if (!same(scope, next)) throw new Error(codes.denied);
    setSettings(next); setAgentId(next.agentId ?? ''); setChoosing(false);
  }, [scope]);
  useEffect(() => {
    const key = ++generation.current;
    const created = pendingProfile.current;
    pendingProfile.current = null;
    setBusy('load');
    void window.studio.deviceManagerSettings(scope).then(next => {
      if (key !== generation.current) return;
      acceptSettings(next);
      // Saving a local profile neither grants manager access nor assigns it to a team.
      if (!created) return;
      if (next.revision !== created.revision) {
        setNotice(t.selectionChanged);
      } else if (!next.profiles.some(p => p.id === created.id && p.name === created.name && p.model === created.model)) {
        setNotice(t.profileLocal);
      } else {
        focusProfile.current = true;
        setAgentId(created.id);
      }
    }).catch(reason => {
      if (key === generation.current) { setSettings(null); setNotice(messages[safeCode(reason)]); }
    }).finally(() => { if (key === generation.current) setBusy(null); });
    return () => { generation.current++; };
  }, [scope, retry, acceptSettings]);

  async function act(action: 'save' | 'preview' | 'run') {
    if (!settings || blocked || running.current) return;
    if (action !== 'save' && (!available || quota || !question.trim())) return;
    if (action === 'run' && !projection) return;
    const key = ++generation.current;
    clear(); setBusy(action);
    try {
      if (action === 'save') {
        const next = await window.studio.saveDeviceManager({ ...scope, expectedRevision: settings.revision, agentId: agentId || null });
        if (key === generation.current) acceptSettings(next);
      } else if (action === 'preview') {
        const next = await window.studio.previewDeviceManager({ ...scope, question: question.trim() });
        if (key !== generation.current) return;
        if (!same(scope, next)) throw new Error(codes.denied);
        if (version !== current.current || next.agentId !== agentId || next.revision !== settings.revision) throw new Error(codes.changed);
        acceptSettings(next); setProjection(next);
      } else if (projection) {
        running.current = true;
        const next = await window.studio.startDeviceManager({ ...scope, question: projection.question, approval: projection.approval, confirmed: true });
        if (key !== generation.current) return;
        if (!same(scope, next)) throw new Error(codes.denied);
        setSettings({ ...settings, attempts: next.attempts, limit: next.limit });
        if (version === current.current) setAnswer(next);
        else setChanged(true);
      }
    } catch (reason) {
      if (key !== generation.current) return;
      const code = safeCode(reason);
      if (code === codes.denied) { denied(); return; }
      setNotice(messages[code]);
      if (action === 'run' || [codes.profile, codes.limit, codes.changed].some(c => c === code)) setRetry(r => r + 1);
    } finally {
      if (key === generation.current) {
        running.current = false; setBusy(null);
      }
    }
  }

  async function stop() {
    if (!running.current || busy === 'stop') return;
    setBusy('stop');
    try { await window.studio.stopDeviceManager(scope); }
    catch { if (running.current) { setBusy('run'); setNotice(messages[codes.stop]); } }
  }

  const inFlight = busy === 'run' || busy === 'stop';
  const answers = answer?.references.map(id => board.cards.find(c => c.id === id)).filter(c => c !== undefined) ?? [];
  return <>
    <section className="device-manager" aria-label={t.device}>
      <header>
        <h3>{profileOnly ? t.privateTeam : t.device}</h3>
        <span><LockKeyhole size={13} aria-hidden="true" /> {t.onlyYou}</span>
      </header>
      {settings ? <>
        {(settings.profiles.length > 0 || settings.agentId) && <div className="device-manager-profile">
          {available ? <>
            <AgentIdentity agentId={selected.id} name={selected.name} kind="codex" role="management" />
            {selected.model && <span>{selected.model}</span>}
            {!projection && <button type="button" className="text-button" disabled={blocked}
              onClick={() => setChoosing(true)}>{t.changeProfile}</button>}
          </> : <>
          <label>{t.fixedProfile}
            <select ref={profileChoice} value={agentId} disabled={blocked || Boolean(projection)} onChange={event => {
              clear(); setAgentId(event.currentTarget.value);
            }}>
              <option value="">{t.noAgent}</option>
              {agentId && !selected && <option value={agentId} disabled>{t.missingProfile}</option>}
              {settings.profiles.map(p => <option key={p.id} value={p.id}>{p.name}{/\bcodex\b/i.test(p.name) ? '' : ' · Codex'}{p.model ? ' · ' + p.model : ''}</option>)}
            </select>
          </label>
          {dirty ? <button className="secondary-button small" type="button" disabled={blocked}
            onClick={() => void act('save')}>{agentId ? t.selectManager : t.removeManager}</button>
            : null}
          {choosing && <button type="button" className="text-button" disabled={blocked} onClick={() => {
            setChoosing(false); setAgentId(settings.agentId ?? '');
          }}>{t.cancel}</button>}
          </>}
        </div>}
        {!settings.profiles.length ? <div className="device-manager-create">
          <p role="status">{busy === 'load' ? t.checking
            : t.needProfile}</p>
          {!offline && typeof window.studio.saveAgent === 'function' && <MemberAgentProfile forManager disabled={blocked}
            onSaved={({ id, name, model }) => {
              pendingProfile.current = { id, name, model, revision: settings.revision };
              clear(); setRetry(value => value + 1);
            }} />}
        </div> : !available && <p>{t.privacy}</p>}
        {profileOnly && available && <p>{t.openChat}{t.privateAction.replace('{name}', () => selected.name)}{t.privateSuffix}</p>}
        {!board.cards.length && available && <p>{t.firstSteps}</p>}
        {!profileOnly && available && <>
          {projection ? <div tabIndex={-1} ref={previewPanel}><Projection preview={projection} /></div> : <label>{t.projectQuestion}
            <textarea rows={2} ref={questionBox} maxLength={600} disabled={blocked}
              placeholder={board.cards.length ? t.cardQuestion : t.help}
              value={question} onChange={event => { clear(); setQuestion(event.currentTarget.value); }} />
          </label>}
          <div className="device-manager-actions">
            {inFlight ? <>
              <button type="button" className="secondary-button small" onClick={() => void stop()} disabled={busy === 'stop'}>
                <Square size={13} aria-hidden="true" />{t.stop}</button>
              <span role="status">{busy === 'stop' ? t.stopping : board.cards.length ? t.reviewing : t.answering}</span>
            </> : <>
              {projection ? <>
                <button type="button" className="primary-button small" disabled={blocked || Boolean(quota)}
                  onClick={() => void act('run')}>{t.send}</button>
                <button type="button" className="text-button" disabled={blocked} onClick={() => {
                  clear(); requestAnimationFrame(() => questionBox.current?.focus());
                }}>{t.editQuestion}</button>
              </> : <button type="button" className="secondary-button small"
                disabled={blocked || Boolean(quota) || !question.trim()}
                onClick={() => void act('preview')}>{busy === 'preview' ? t.loadingData : t.previewAction}</button>}
              <span>{settings.attempts} {t.of} {settings.limit} {t.requests}</span>
            </>}
          </div>
          {quota && <div>
            <p role="status">{t.limitHint}</p>
            <button type="button" className="text-button" disabled={blocked} onClick={() => {
              setNotice(''); setRetry(r => r + 1);
            }}>{t.refreshLimit}</button>
          </div>}
          {changed && <p role="status">{t.cardsChanged}</p>}
          {answer && <div className="device-manager-answer">
            <strong>{t.replyFrom} {selected.name}</strong>
            <p role="status"><ModelAnswerText text={answer.answer} /></p>
            {onPrepareReply && <div>
              <button type="button" className="secondary-button small" disabled={blocked}
                onClick={() => onPrepareReply(answer.answer)}>{t.draftReply}</button>
              <p>{t.draftHint}</p>
            </div>}
            {answers.length > 0 && <div className="device-manager-sources">
              {answers.map(card => onOpenCard ? <button key={card.id} type="button" className="text-button"
                  disabled={editing} onClick={() => onOpenCard(card.id)}>{card.title}<ArrowUpRight size={14} aria-hidden="true" /></button>
                : <span key={card.id}>{card.title}</span>)}
            </div>}
            {board.cards.length > 0 && <p>{answer.proposals.length ? t.review
              : t.noProposal}</p>}
          </div>}
        </>}
      </> : busy ? <p role="status">{t.loadingProfiles}</p>
        : <button type="button" className="text-button" onClick={() => { clear(); setRetry(r => r + 1); }}>{t.reload}</button>}
      {notice && <p role="alert">{notice}</p>}
    </section>
    {!profileOnly && settings && board.cards.length > 0 && <TeamManagerCoordination workspaceId={workspaceId} projectId={projectId} memberId={memberId} standalone
      deviceSuggestions={answer?.proposals} board={board} offline={offline} refresh={0}
      cardEditing={Boolean(busy || projection || choosing)} onEditing={setEditing} onOpenCard={onOpenCard}
      onSelect={id => onOpenCard?.(id)} onSaved={clear} onAccessDenied={denied} />}
  </>;
}
