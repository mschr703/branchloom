import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Camera, Circle, Pause, Pen, Play, Undo2 } from 'lucide-react';
import { feedbackClock, type FeedbackBar, type FeedbackWindowAPI, type FeedbackWindowView } from '../shared/feedback-round';
import { LOOK, type QuestionLook } from '../shared/question';
import { drawMarks, isMark, type Mark } from './feedback-drawing';
import { FeedbackEars } from './feedback-ears';
import { barProblem, feedbackPhrases, type FeedbackText } from './feedback-round-language';
import { LANGUAGE_OPTIONS } from './language';
import { comboLabel } from './shortcut-language';
import '@fontsource-variable/ibm-plex-sans/wght.css';
import './feedback-window.css';

declare global { interface Window { feedbackWindow: FeedbackWindowAPI } }

const DOTS = 5;

function wear(look: QuestionLook, language: string): void {
  const root = document.documentElement;
  root.lang = language;
  root.style.colorScheme = look.dark ? 'dark' : 'light';
  for (const name of LOOK) root.style.setProperty(`--${name}`, look[name]);
}
const textIn = (language: string): FeedbackText => feedbackPhrases.speak(LANGUAGE_OPTIONS.find(({ value }) => value === language)?.value ?? 'de');

/** The dots show the sound that really comes in. A silent microphone leaves them still. */
function Dots({ ears, on }: { ears: FeedbackEars; on: boolean }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dots = [...row.current!.children] as HTMLElement[], calm = matchMedia('(prefers-reduced-motion: reduce)');
    const show = (levels: number[]) => dots.forEach((dot, index) => dot.style.setProperty('--level', levels[index]!.toFixed(3)));
    show(dots.map(() => 0));
    if (!on) return;
    let frame = 0;
    // The middle dot hears first, the outer ones follow it.
    const past: number[] = [];
    const next = () => {
      const heard = ears.level(), before = past[0] ?? 0;
      past.unshift(heard > before ? before + (heard - before) * 0.55 : before + (heard - before) * 0.14);
      past.length = Math.min(past.length, 16);
      const middle = (DOTS - 1) / 2;
      show(dots.map((_, index) => {
        const away = Math.abs(index - middle);
        return calm.matches ? Math.round((past[0] ?? 0) * 2) / 2 : (past[Math.round(away * 4)] ?? 0) * (1 - away * 0.18);
      }));
      frame = requestAnimationFrame(next);
    };
    frame = requestAnimationFrame(next);
    return () => cancelAnimationFrame(frame);
  }, [ears, on]);
  return <div className="dots" ref={row} aria-hidden="true">{Array.from({ length: DOTS }, (_, index) => <i key={index} />)}</div>;
}

function Time({ spokenMs, since }: Pick<FeedbackBar, 'spokenMs' | 'since'>) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (since === null) return;
    const timer = setInterval(() => tick(value => value + 1), 250);
    return () => clearInterval(timer);
  }, [since]);
  return <strong>{feedbackClock(spokenMs + (since === null ? 0 : Math.max(0, Date.now() - since)))}</strong>;
}

export function Bar({ bar, api }: { bar: FeedbackBar; api: FeedbackWindowAPI }) {
  const t = textIn(bar.language), { state, pictures, problem } = bar;
  const ears = useMemo(() => new FeedbackEars(api, bar.microphone), [api, bar.microphone]);
  const listening = state === 'starting' || state === 'recording';
  useEffect(() => { ears.listen(listening); }, [ears, listening]);
  const held = useRef<{ x: number; y: number } | null>(null), [dragged, setDragged] = useState(false);
  const key = bar.photoKeys[0] && comboLabel(bar.photoKeys[0], t.language), over = state === 'finishing';
  const photo = key ? t('Bild aufnehmen ({0})', key) : t('Bild aufnehmen');
  const grab = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    held.current = { x: event.screenX - window.screenX, y: event.screenY - window.screenY };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragged(true);
  };
  const drag = (event: PointerEvent) => { if (held.current) void api.move(event.screenX - held.current.x, event.screenY - held.current.y); };
  const drop = () => { held.current = null; setDragged(false); };
  const status = state === 'starting' ? t('Startet') : state === 'paused' ? t('Angehalten') : over ? t('Letzte Worte') : pictures ? t('{0} {0|Bild|Bilder}', pictures) : '';
  return <div className="bar" data-state={state} data-dragged={dragged || undefined} role="group" aria-label={t('Feedback-Runde')}
    onPointerDown={grab} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop}>
    <Dots ears={ears} on={state === 'recording'} />
    <div className="time" role="status">{problem ? <span className="problem">{t(barProblem[problem])}</span> : <><Time {...bar} />{status && <span>{status}</span>}</>}</div>
    <button type="button" disabled={over} title={photo} aria-label={photo} onClick={() => void api.photo()}><Camera size={18} aria-hidden />{key && key.length <= 4 && <kbd>{key}</kbd>}</button>
    {listening ? <button type="button" title={t('Anhalten')} aria-label={t('Anhalten')} onClick={() => void api.pause()}><Pause size={17} aria-hidden /></button>
      : <button type="button" disabled={over} title={t('Weiter aufnehmen')} aria-label={t('Weiter aufnehmen')} onClick={() => void api.resume()}><Play size={17} aria-hidden /></button>}
    <button type="button" className="main" disabled={over} onClick={() => void api.finish()}>{t('Fertig')}</button>
  </div>;
}

function usePicture(api: FeedbackWindowAPI): { url: string | null; failed: boolean } {
  const [state, setState] = useState<{ url: string | null; failed: boolean }>({ url: null, failed: false });
  useEffect(() => {
    let url: string | null = null, live = true;
    api.picture().then(bytes => { if (live) setState({ url: url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>])), failed: false }); },
      () => { if (live) setState({ url: null, failed: true }); });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [api]);
  return state;
}

export function Small({ shownMs, language, api }: { shownMs: number; language: string; api: FeedbackWindowAPI }) {
  const t = textIn(language), { url, failed } = usePicture(api);
  return <button type="button" className="small" onPointerEnter={() => void api.hold(true)} onPointerLeave={() => void api.hold(false)} onClick={() => void api.draw()} disabled={failed}>
    {url && <img src={url} alt="" draggable={false} />}
    <span>{failed ? t('Das Bild lässt sich nicht anzeigen.') : <><Pen size={14} aria-hidden />{t('Klicken zum Einkreisen')}</>}</span>
    <i style={{ '--shown': `${shownMs}ms` } as CSSProperties} aria-hidden="true" />
  </button>;
}

export function Draw({ language, api, done = false }: { language: string; api: FeedbackWindowAPI; done?: boolean }) {
  const t = textIn(language), { url, failed } = usePicture(api);
  const sheet = useRef<HTMLCanvasElement>(null), picture = useRef<HTMLImageElement | null>(null), open = useRef<Mark | null>(null);
  const [kind, setKind] = useState<Mark['kind']>('pen'), [marks, setMarks] = useState<Mark[]>([]), [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const scale = () => { const canvas = sheet.current!; return canvas.width / Math.max(1, canvas.clientWidth); };
  const paint = (all: readonly Mark[]) => { if (picture.current) drawMarks(sheet.current!.getContext('2d')!, picture.current, all, scale()); };

  useEffect(() => {
    if (!url) return;
    const image = new Image();
    image.onload = () => {
      const canvas = sheet.current;
      if (!canvas) return;
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      picture.current = image;
      setReady(true);
    };
    image.onerror = () => setError(true);
    image.src = url;
  }, [url]);
  useEffect(() => { if (ready) paint(marks); }, [ready, marks]);

  const at = (event: { offsetX: number; offsetY: number }) => ({ x: event.offsetX * scale(), y: event.offsetY * scale() });
  const down = (event: PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 || !ready || busy) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    open.current = { kind, points: [at(event.nativeEvent)] };
  };
  const move = (event: PointerEvent) => {
    if (!open.current) return;
    open.current.points.push(...(event.nativeEvent.getCoalescedEvents?.() ?? []).map(at), at(event.nativeEvent));
    paint([...marks, open.current]);
  };
  const up = () => {
    const mark = open.current;
    open.current = null;
    if (mark && isMark(mark, scale())) setMarks([...marks, mark]); else if (mark) paint(marks);
  };
  const leave = async (keep: boolean) => {
    if (busy) return;
    setBusy(true); setError(false);
    try {
      const png = keep && marks.length ? await new Promise<Blob | null>(resolve => sheet.current!.toBlob(resolve, 'image/png')) : null;
      if (keep && marks.length && !png) throw new Error();
      await api.drawn(png && new Uint8Array(await png.arrayBuffer()));
    } catch { setError(true); setBusy(false); }
  };
  useEffect(() => { if (done && ready) void leave(true); }, [done, ready]);
  const undo = () => setMarks(all => all.slice(0, -1));
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (event.key === 'Escape') void leave(false);
      else if (event.key === 'Enter' && !(event.target as Element).closest?.('button')) void leave(true);
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); undo(); }
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  });
  return <div className="draw" role="dialog" aria-label={t('Einkreisen oder zeichnen')}>
    <header>
      {([['pen', Pen, 'Stift'], ['circle', Circle, 'Kreis']] as const).map(([value, Icon, name]) =>
        <button key={value} type="button" aria-pressed={kind === value} onClick={() => setKind(value)}><Icon aria-hidden />{t(name)}</button>)}
      <button type="button" disabled={!marks.length || busy} onClick={undo}><Undo2 aria-hidden />{t('Rückgängig')}</button>
      {error || failed ? <p role="alert">{failed ? t('Das Bild lässt sich nicht anzeigen.') : t('Das Bild ließ sich nicht speichern. Versuch es noch einmal.')}</p> : <p>{t('Du kannst dabei weiterreden.')}</p>}
      <button type="button" disabled={busy} title="Esc" onClick={() => void leave(false)}>{t('Ohne Zeichnung')}</button>
      <button type="button" className="main" disabled={busy || !ready} title="Enter" onClick={() => void leave(true)}>{t('Fertig')}</button>
    </header>
    <div className="sheet"><canvas ref={sheet} width={0} height={0} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} /></div>
  </div>;
}

function FeedbackWindow({ api, first }: { api: FeedbackWindowAPI; first: FeedbackWindowView }) {
  const [view, setView] = useState(first);
  useEffect(() => {
    const off = api.onView(setView);
    // Something may have changed between the first look and now.
    void api.view().then(setView, () => undefined);
    return off;
  }, [api]);
  return view.kind === 'bar' ? <Bar bar={view.bar} api={api} />
    : view.kind === 'picture' ? <Small shownMs={view.shownMs} language={view.language} api={api} /> : <Draw language={view.language} api={api} done={view.done} />;
}

const place = document.getElementById('view');
if (place && window.feedbackWindow) void window.feedbackWindow.view().then(first => {
  const { look, language } = first.kind === 'bar' ? first.bar : first;
  wear(look, language);
  createRoot(place).render(<FeedbackWindow api={window.feedbackWindow} first={first} />);
});
