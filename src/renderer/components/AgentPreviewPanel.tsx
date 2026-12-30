import { useEffect, useRef, useState } from 'react';
import type { PreviewCommand, PreviewStatus, PreviewImageRequest, OfflineAction, PreviewLaunch } from '../../shared/agent-preview';
import { maxOfflineDemoSteps } from '../../shared/agent-preview';
import { AgentPreviewDemo } from './AgentPreviewDemo';
import { previewText } from './agent-preview-language';
import { useTypedText } from '../typed-text';
import './agent-preview.css';

interface Props {
  cardId: string; cardTitle: string; sessionId: string; language: keyof typeof previewText;
  initiallyOpen?: boolean;
}

export function AgentPreviewPanel(props: Props) {
  const [expanded, setExpanded] = useState(Boolean(props.initiallyOpen));
  return <details className="agent-preview" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>{previewText[props.language].title}</summary>
    {expanded && <PreviewTools key={JSON.stringify([props.sessionId, props.cardId])} {...props} />}
  </details>;
}

const command = (input: PreviewCommand) => window.studio.agentPreviewCommand(input);
const capture = (input: PreviewImageRequest) => window.studio.agentPreviewImage(input);

function PreviewTools({ cardId, cardTitle, sessionId, language }: Props) {
  const t = previewText[language];
  const [status, setStatus] = useState<PreviewStatus | null>(null);
  const [frame, setFrame] = useState<{ key: string; src: string } | null>(null);
  const [operation, setOperation] = useState<PreviewCommand['op'] | null>(null);
  const busy = operation !== null;
  const [error, setError] = useState<keyof typeof t | null>(null);
  const [note, setNote] = useState('');
  const pending = useRef<PreviewCommand['op'] | null>(null);
  const sequence = useRef(0);
  const instance = useRef('');
  const current = status?.active;
  const scope = { cardId, sessionId };
  const id = current?.instanceId;
  const version = current?.revision;
  const frameKey = id + '/' + version;

  useEffect(() => {
    let live = true;
    const refresh = async () => {
      if (pending.current) return;
      const request = ++sequence.current;
      try {
        const next = await command({ op: 'status', cardId, sessionId });
        if (!live || request !== sequence.current) return;
        if (instance.current && next.active?.instanceId !== instance.current) {
          instance.current = '';
          setNote('');
          setError(previous => previous === 'demoFailed' ? previous : 'ended');
        }
        setStatus(next);
      } catch {
        if (live && request === sequence.current) setError('failed');
      }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 1800);
    return () => {
      live = false;
      clearInterval(timer);
      sequence.current++;
      if (instance.current) void command({ op: 'close', cardId, sessionId, instanceId: instance.current }).catch(() => undefined);
    };
  }, [cardId, sessionId]);

  useEffect(() => {
    let current = true;
    if (id && version !== undefined) {
      void capture({ cardId, sessionId, instanceId: id, revision: version })
        .then(src => { if (current && src.startsWith('data:image/png;base64,')) setFrame({ key: frameKey, src }); })
        .catch(() => { if (current) setError('failed'); });
    } else setFrame(null);
    return () => { current = false; };
  }, [cardId, sessionId, id, version, frameKey]);

  async function send(input: PreviewCommand) {
    if (pending.current && !(pending.current === 'demo-replay' && input.op === 'close')) return;
    if (input.op === 'prepare') { instance.current = input.instanceId; setNote(''); }
    const request = ++sequence.current;
    pending.current = input.op;
    setOperation(input.op);
    setError(null);
    try {
      const result = await command(input);
      if (request !== sequence.current) return;
      setStatus(result);
      instance.current = result.active?.instanceId ?? '';
      if (input.op === 'return' || input.op === 'close') setNote('');
    } catch {
      if (request !== sequence.current) return;
      if (input.op === 'prepare') instance.current = '';
      setError(input.op === 'prepare' ? 'unsupported' : input.op === 'demo-replay' ? 'demoFailed' : 'failed');
    } finally {
      if (request === sequence.current) { pending.current = null; setOperation(null); }
    }
  }

  const page = current?.page;
  const step = current ? { ...scope, instanceId: current.instanceId, revision: current.revision } : null;
  const proposal = current?.proposal;
  const owner = current?.owner;
  useTypedText(owner === 'user' && !!note.trim());
  const validFrame = frame?.key === frameKey;
  const demo = current?.demo;
  const canMove = !busy && validFrame && (!demo || (demo.state === 'recording' && demo.steps.length < maxOfflineDemoSteps));
  function actionText(action: OfflineAction) {
    if (action.kind !== 'toggle') return t[action.kind];
    const section = page?.sections[action.index];
    return section ? (section.open ? t.fold : t.expand) + ' · ' + section.label : '';
  }
  const receipt = status?.receipt;
  return <section className="agent-preview-tools" aria-label={t.title} aria-busy={busy}>
    {status?.origin && <p><strong>{cardTitle}</strong> · {status.agentName}<br /><code>{status.origin}</code></p>}
    {!current && status?.available && status.previewId && <>
      <p>{t.limit}</p>
      <button type="button" className="secondary-button" disabled={busy}
        onClick={() => void send({ ...scope, op: 'prepare', confirmed: true, instanceId: crypto.randomUUID(), previewId: status.previewId! })}>{t.prepare}</button>
    </>}
    {status && !current && !status.available && !receipt && <p>{t.needs}</p>}
    {current && page && step && <>
      <div className="agent-preview-row">
        <strong role="status">{t[current.owner === 'closed' ? 'ended' : current.owner]}</strong>
        <button type="button" className="text-button" disabled={busy && operation !== 'demo-replay'}
          onClick={() => void send({ ...scope, op: 'close', instanceId: current.instanceId })}>{t.stop}</button>
      </div>
      <div className="agent-preview-frame">{frame && validFrame ? <img src={frame.src} alt={t.frame} width={900} height={640} /> : <span>{t.loading}</span>}</div>
      <p>{t.position} {page.y} px · {t.until} {new Date(current.expires).toLocaleTimeString(language)}</p>
      {owner === 'review' && <>
        <p>{t.sharing}</p>
        {page.sections.length > 0 && <ul>{page.sections.map(s => <li key={s.index}>{s.label} · {s.open ? t.opened : t.folded}</li>)}</ul>}
        <button type="button" className="primary-button" disabled={busy || !validFrame}
          onClick={() => void send({ ...step, op: 'approve', confirmed: true })}>{t.approve}</button>
      </>}
      {owner === 'agent' && <>
        {proposal && <>
          <p role="status">{t.proposes} <strong>{actionText(proposal.action)}</strong></p>
          <div className="agent-preview-row">
            <button type="button" className="primary-button" disabled={busy || !validFrame}
              onClick={() => void send({ ...step, op: 'decide', proposalId: proposal.id, approved: true })}>{t.permit}</button>
            <button type="button" className="secondary-button" disabled={busy}
              onClick={() => void send({ ...step, op: 'decide', proposalId: proposal.id, approved: false })}>{t.deny}</button>
          </div>
        </>}
        {!proposal && <p>{current.stepsLeft ? t.wait : t.exhausted}</p>}
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void send({ ...step, op: 'take', confirmed: true })}>{t.take}</button>
      </>}
      {owner === 'user' && <>
        <div className="agent-preview-row">
          {(['up','down'] as const).map(kind => <button key={kind} type="button" className="secondary-button"
            disabled={!canMove || (kind === 'up' ? page.y <= 0 : page.y + page.height >= page.total)}
            onClick={() => void send({ ...step, op: 'move', action: { kind } })}>{t[kind]}</button>)}
        </div>
        {page.sections.filter(section => section.visible).map(({ index }) => <button key={index} type="button"
          className="secondary-button" disabled={!canMove}
          onClick={() => void send({ ...step, op: 'move', action: { kind: 'toggle', index } })}>{actionText({ kind: 'toggle', index })}</button>)}
        {(demo || page.total > page.height || page.sections.some(s => s.visible)) &&
          <AgentPreviewDemo t={t} demo={demo} disabled={busy || !validFrame} note={note} onNote={setNote}
            onAction={op => void send({ ...step, op, confirmed: true })} />}
        <label>{t.note}<input type="text" maxLength={240} value={note} autoComplete="off" disabled={busy}
          onChange={event => setNote(event.target.value)} /></label>
        <p>{t.returnHint}</p>
        <button type="button" className="primary-button" disabled={busy || !validFrame || !note.trim() || demo?.state === 'recording'}
          onClick={() => void send({ ...step, op: 'return', confirmed: true, note })}>{t.submit}</button>
      </>}
    </>}
    {receipt && owner !== receipt.state && <p role="status">{t[receipt.state]} · {new Date(receipt.updatedAt).toLocaleString(language)} · {receipt.scrollY} px</p>}
    {(busy || !status && !error) && <span role="status">{t.loading}</span>}
    {error && <p className="inline-error" role="alert">{t[error]}</p>}
  </section>;
}

/** A failed preview request must not silently launch an ordinary reader instead. */
export function usePreviewChoice(cardId: string, agentId: string, key: string, eligible: boolean,
  language: keyof typeof previewText, disabled: boolean) {
  const t = previewText[language];
  const [choice, setChoice] = useState<{ key: string; cardId: string; launch?: PreviewLaunch | null } | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const requestId = useRef(0);
  const selected = choice?.cardId === cardId;
  const launch = selected && eligible && choice.key === key ? choice.launch : null;
  const reset = () => { requestId.current++; setChoice(null); };
  async function check() {
    const id = ++requestId.current;
    setChoice({ key, cardId });
    const result = await window.studio.agentPreviewLaunch({ cardId, agentId }).catch(() => null);
    if (requestId.current === id) setChoice({ key, cardId, launch: result });
  }
  return {
    blocked: selected && !launch,
    approval: launch?.approval,
    opened, setOpened, reset,
    option: !eligible && !selected ? null : <div className="agent-preview-choice">
      <label><input type="checkbox" checked={selected} disabled={disabled}
        onChange={event => event.target.checked ? void check() : reset()} />{t.opt}</label>
      {selected && (launch ? <p role="status"><code>{launch.origin}</code> · {t.tip}</p> :
        launch === undefined ? <p role="status">{t.loading}</p> : <>
          <p role="alert">{choice.key !== key ? t.retry : t.needs}</p>
          {eligible && <button type="button" className="text-button" disabled={disabled} onClick={() => void check()}>{t.check}</button>}
        </>)}
    </div>,
  };
}
