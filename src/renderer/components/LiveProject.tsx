import { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, Radio, Square } from 'lucide-react';
import type { LanguagePreference } from '../language';
import type { DevicePage, FrameSource, LiveRequest, PreviewStatus, PreviewTarget } from '../../shared/live-presentation';
import { LIVE_REFRESH_MS } from '../../shared/team-live-preview';
import { presentationText } from './presentation-text';
import './result-actions.css';

interface Props {
  projectId: string;
  remote?: PreviewTarget;
  source?: FrameSource;
  language: LanguagePreference;
}

function stop(target: PreviewTarget, streamId: string) {
  return window.studio.livePresentation({ target, streamId, action: 'stop' }).catch(() => undefined);
}

export function LiveProject(props: Props) {
  const { projectId, remote } = props;
  const [host, setHost] = useState<PreviewTarget>();
  useEffect(() => {
    if (remote || !window.studio.livePresentation) return;
    let valid = true;
    void window.studio.teamProjectLink(projectId).then(async link => {
      if (!link || !valid) return;
      const owner = await window.studio.hostedTeamMemberActivity(projectId);
      if (valid && owner?.ownerMemberId) setHost({ workspaceId: link.workspaceId,
        expectedMemberId: owner.ownerMemberId, projectId, hosted: true });
    }).catch(() => undefined);
    return () => { valid = false; };
  }, [projectId, remote]);
  const target = remote ?? host;
  if (!target || target.projectId !== projectId || !target.expectedMemberId || !window.studio.livePresentation) return null;
  return <LivePanel {...props} target={target} key={JSON.stringify([target.workspaceId, projectId, target.expectedMemberId,
    target.hosted, props.source?.kind, props.source?.commit])} />;
}

function LivePanel({ source, target, language }: Props & { target: PreviewTarget }) {
  const t = presentationText(language);
  const [page, setPage] = useState<DevicePage>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'device' | 'paused' | 'unavailable'>();
  const [confirm, setConfirm] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [state, setState] = useState<PreviewStatus>();
  const own = useRef<string | null>(null);
  const token = useRef(0);
  const pageEpoch = useRef(0);
  const mounted = useRef(false);
  const pending = useRef(false);
  const latest = useRef(source ?? page?.source);
  latest.current = source ?? page?.source;
  const known = useRef<PreviewStatus['stream']>(null);
  const expiry = useRef<number | undefined>(undefined);

  function disconnect() {
    token.current++; pageEpoch.current++;
    pending.current = false;
    window.clearTimeout(expiry.current);
    const id = own.current;
    own.current = null;
    known.current = null;
    if (id) void stop(target, id);
  }

  function clear() {
    disconnect();
    setState(undefined); setPage(undefined); setBusy(false); setConfirm(false); setZoom(false);
  }

  async function exchange(request: LiveRequest) {
    if ((pending.current && request.action !== 'start') || !mounted.current || document.hidden) return;
    const generation = ++token.current;
    pending.current = true;
    const started = Date.now();
    const starting = request.action === 'start';
    if (starting) setBusy(true);
    try {
      const result = await window.studio.livePresentation(request);
      if (generation !== token.current || !mounted.current || document.hidden) {
        if (starting && result.stream && result.presenting) void stop(target, result.stream.streamId);
        return;
      }
      if (result.projectId !== target.projectId || result.workspaceId !== target.workspaceId ||
        result.expectedMemberId !== target.expectedMemberId) throw Error();
      const stream = result.stream;
      if (starting || request.action === 'tick') {
        if (!result.presenting || !stream || stream.presenterId !== target.expectedMemberId ||
          stream.commit !== request.source.commit || (!starting && stream.streamId !== own.current)) throw Error();
        own.current = stream.streamId;
      }
      window.clearTimeout(expiry.current);
      if (stream) {
        const previous = known.current;
        const remaining = stream.remainingMs - Math.max(0, Date.now() - started);
        if (!Number.isFinite(remaining) || remaining <= 0) throw Error();
        if (!stream.picture && previous?.streamId === stream.streamId && previous.frameId === stream.frameId)
          stream.picture = previous.picture;
        if (!stream.picture?.startsWith('data:image/png;base64,')) throw Error();
        expiry.current = window.setTimeout(() => { clear(); setProblem('paused'); }, Math.min(15_000, remaining));
      } else setZoom(false);
      if (!result.canShare || stream) setConfirm(false);
      if (!result.canShare || (stream && !own.current)) { pageEpoch.current++; setPage(undefined); }
      known.current = stream;
      setState(result);
      setProblem(current => current === 'unavailable' || starting ? undefined : current);
    } catch {
      if (generation !== token.current) return;
      clear();
      setProblem(starting || request.action === 'tick' ? 'paused' : 'unavailable');
    } finally {
      if (generation === token.current) {
        pending.current = false;
        if (starting) setBusy(false);
      }
    }
  }

  useEffect(() => {
    mounted.current = true;
    const poll = () => {
      if (document.hidden || pending.current) return;
      const id = own.current;
      if (id && !latest.current) { clear(); return; }
      void exchange(id && latest.current ? { target, action: 'tick', streamId: id, source: latest.current }
        : { target, action: 'read', knownFrameId: known.current?.frameId });
    };
    const visibility = () => { if (document.hidden) clear(); else poll(); };
    const offline = () => { clear(); setProblem('unavailable'); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('offline', offline);
    window.addEventListener('online', poll);
    const timer = window.setInterval(poll, LIVE_REFRESH_MS);
    poll();
    return () => {
      mounted.current = false; window.clearInterval(timer); disconnect();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', poll);
    };
  }, []);

  async function prepare(next?: DevicePage['source']) {
    const generation = ++pageEpoch.current;
    setBusy(true); setProblem(undefined); setConfirm(false);
    try {
      const result = await window.studio.liveDevicePage({ target, source: next });
      if (!mounted.current || document.hidden || !result.image.startsWith('data:image/png;base64,')) return;
      if (next && result.source.commit !== next.commit) throw Error();
      if (generation === pageEpoch.current && !document.hidden) setPage(result);
    } catch {
      if (mounted.current && generation === pageEpoch.current) { clear(); setProblem('device'); }
    } finally { if (mounted.current) setBusy(false); }
  }
  const stream = state?.stream;
  const presenting = !!stream && own.current === stream.streamId;
  const canShow = state?.canShare && !stream;
  const local = source ?? page?.source;
  const image = stream?.picture ?? (canShow && page?.image);
  const fixed = source?.kind === 'joint';
  return <section className="live-project" aria-label={t('live')}>
    <div className="live-heading">
      <Radio size={16} aria-hidden />
      <strong>{t(presenting ? 'title' : 'live')}</strong>
      {stream && <><bdi>{stream.presenterName}</bdi><code>{stream.commit.slice(0, 9)}</code></>}
      {stream && (presenting || state?.owner) && <button className="text-button live-stop" type="button" onClick={() => {
        if (!presenting) void stop(target, stream.streamId);
        clear();
      }}><Square size={13} />{t('stop')}</button>}
    </div>
    {problem && <p role="status">{t(problem)}</p>}
    {!problem && !stream && !fixed && !page && <p>{t(state ? target.hosted && !local && canShow ? 'localHelp' : 'idle' : 'wait')}</p>}
    {image && !fixed && <button type="button" className="live-picture" aria-expanded={zoom} onClick={() => setZoom(!zoom)}>
      <img src={image} alt={t(stream ? 'live' : 'preview')} />
      {zoom ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
    </button>}
    {page && (presenting || canShow) && <div className="live-pages">
      <select aria-label={t('page')} value={page.source.page} disabled={busy}
        onChange={event => void prepare({ ...page.source, page: event.currentTarget.value })}>
        {page.pages.map(name => <option key={name}>{name}</option>)}
      </select>
      {(['desktop', 'mobile'] as const).map(viewport => <button key={viewport} type="button" className="text-button"
        aria-pressed={page.source.viewport === viewport} disabled={busy}
        onClick={() => void prepare({ ...page.source, viewport })}>{viewport === 'desktop' ? 'Desktop' : t('mobile')}</button>)}
    </div>}
    {canShow && !local && !target.hosted && <button className="secondary-button" type="button" disabled={busy}
      onClick={() => void prepare()}>{t(busy ? 'wait' : 'local')}</button>}
    {canShow && local && (confirm ? <>
      <p>{t('privacy')}</p>
      <div className="project-result-actions">
        <button type="button" className="primary-button" disabled={busy} onClick={() => void exchange({ target, action: 'start',
          confirmed: true, source: local })}>{t(busy ? 'wait' : 'confirm')}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => setConfirm(false)}>{t('back')}</button>
      </div>
    </> : <button className="secondary-button" type="button" disabled={busy} onClick={() => setConfirm(true)}>
      <Radio size={15} />{t('share')} · <code>{local.commit.slice(0, 9)}</code>
    </button>)}
  </section>;
}
