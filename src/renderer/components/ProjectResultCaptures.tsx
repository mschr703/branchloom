import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Columns2, X } from 'lucide-react';
import type { Card, ProjectQaCapture } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { projectResultCopy } from './project-result-copy';
import { captureSeries, recentCaptures, savedPng, type CaptureSeries } from './project-result-captures';
import './project-result-view.css';
import './project-result-captures.css';

type Copy = ReturnType<typeof projectResultCopy>;
type Check = (cardId: string, reportId: string) => void;

function ReportLink({ shot, t, onCheck }: { shot: ProjectQaCapture; t: Copy; onCheck: Check }) {
  return <button type="button" className="project-result-link project-result-check" onClick={() => onCheck(shot.cardId, shot.id)}>
    {t.check}<ArrowUpRight size={14} aria-hidden="true" /></button>;
}

function ComparisonImage({ shot, label, t }: { shot: ProjectQaCapture; label: string; t: Copy }) {
  const [image, setImage] = useState<string | null>();
  useEffect(() => {
    let active = true;
    void savedPng(shot).then(png => { if (active) setImage(png); });
    return () => { active = false; };
  }, [shot]);
  if (image === undefined) return <p role="status">{t.captureLoading}</p>;
  if (!image) return <p role="alert">{t.captureError}</p>;
  return <img alt={label + ' · ' + t.longDate.format(Date.parse(shot.endedAt))} src={image} onError={() => setImage(null)} />;
}

function ComparisonPair({ shots, t, onCheck }: { shots: ProjectQaCapture[]; t: Copy; onCheck?: Check }) {
  const [after, setAfter] = useState(shots[0]!);
  const [before, setBefore] = useState(() => shots.find(row => Date.parse(row.endedAt) < Date.parse(after.endedAt))!);
  return <div className="project-result-pair">
    {[
      { label: t.before, selected: before, set: setBefore, options: shots.filter(row => Date.parse(row.endedAt) < Date.parse(after.endedAt)) },
      { label: t.after, selected: after, set: setAfter, options: shots.filter(row => Date.parse(row.endedAt) > Date.parse(before.endedAt)) },
    ].map(({ label, selected, set, options }) => <div key={label} role="group" aria-label={label}>
      <label>{label}
        <select value={selected.id} aria-label={label} disabled={options.length === 1}
          onChange={event => {
            const next = options.find(row => row.id === event.target.value);
            if (next) set(next);
          }}>
          {options.map(shot => <option key={shot.id} value={shot.id}>
            {t.longDate.format(Date.parse(shot.endedAt))} · #{shot.id.slice(0, 8)}
          </option>)}
        </select>
      </label>
      <div className="project-result-frame">
        <ComparisonImage key={selected.id} shot={selected} label={label} t={t} />
      </div>
      {onCheck && <ReportLink shot={selected} onCheck={onCheck} t={t} />}
    </div>)}
  </div>;
}

function Compare({ groups, cards, t, onCheck, chat }: {
  groups: CaptureSeries[]; cards: Map<string, Card>; t: Copy; onCheck?: Check; chat?: boolean;
}) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState<number | null>(null);
  const group = index === null ? null : groups[index];
  const open = !!group;
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    return () => node.close();
  }, [open]);

  if (!groups.length) return chat ? null : <p>{t.noPair}</p>;
  return <>
    <button type="button" aria-haspopup="dialog" className={'project-result-compare ' + (chat ? 'project-chat-card-reference' : 'text-button')}
      onClick={() => setIndex(0)}><Columns2 size={16} aria-hidden="true" />{t.compare}</button>
    {group && createPortal(<dialog className="project-result-view project-result-comparison" ref={dialog} aria-modal="true" aria-labelledby={title}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
      onCancel={event => { event.stopPropagation(); event.preventDefault(); setIndex(null); }}>
      <header>
        <h2 id={title}><span>{t.compare}</span><bdi>{cards.get(group.cardId)?.title}</bdi></h2>
        <button type="button" className="icon-button" aria-label={t.close} onClick={() => setIndex(null)}>
          <X size={19} aria-hidden="true" /></button>
      </header>
      <div className="project-result-content">
        {groups.length > 1 ? <label>{t.requested}
          <select value={index!} onChange={event => setIndex(Number(event.target.value))}>
            {groups.map((item, i) => <option key={item.shots[0]!.id} value={i}>
              {cards.get(item.cardId)?.title} · {item.route} · {item.viewport}
            </option>)}
          </select>
        </label> : <p>{t.requested} · <bdi>{group.route}</bdi> · {group.viewport}</p>}
        <ComparisonPair key={group.shots[0]!.id} shots={group.shots} t={t} onCheck={onCheck} />
        <p>{t.byDate}</p>
      </div>
    </dialog>, document.body)}
  </>;
}

// A private chat sees only the selected card's metadata. Read image bytes on demand.
// A change of scope unmounts both the dialog and pending requests immediately.
export function CardCaptureCompare({ projectId, card, language }: { projectId: string; card: Card; language: LanguagePreference }) {
  if (card.projectId !== projectId || card.archivedAt || typeof window === 'undefined' || !window.studio?.cardQaReports) return null;
  return <CardCaptures key={JSON.stringify([projectId, card.id])} card={card} t={projectResultCopy(language)} />;
}

function CardCaptures({ card, t }: { card: Card; t: Copy }) {
  const [groups, setGroups] = useState<CaptureSeries[]>([]);
  useEffect(() => {
    let active = true;
    void window.studio.cardQaReports(card.id).then(reports => {
      if (!active) return;
      const available = reports.filter(row => row.projectId === card.projectId && row.cardId === card.id && row.screenshotAvailable);
      setGroups(captureSeries(recentCaptures(available)));
    }).catch(() => { /* An optional chat action needs confirmed evidence. */ });
    return () => { active = false; };
  }, [card.id, card.projectId]);
  return <Compare groups={groups} cards={new Map([[card.id, card]])} t={t} chat />;
}

export function SavedCaptures({ projectId, cards, t, onCheck }: {
  projectId: string; cards: Map<string, Card>; t: Copy; onCheck?: Check;
}) {
  const [index, setIndex] = useState<{
    rows: ProjectQaCapture[]; images: Map<string, string>; moreAvailable: boolean;
  } | null>();
  const [zoom, setZoom] = useState('');
  useEffect(() => {
    let active = true;
    async function read() {
      const { items, moreAvailable } = await window.studio.listProjectQaCaptures(projectId);
      if (!active) return;
      const rows = recentCaptures(items.filter(row => cards.has(row.cardId)));
      const images = new Map<string, string>();
      await Promise.all(rows.slice(0, 3).map(async row => {
        const png = await savedPng(row);
        if (png) images.set(row.id, png);
      }));
      if (active) setIndex({ rows, images, moreAvailable });
    }
    void read().catch(() => { if (active) setIndex(null); });
    return () => { active = false; };
  }, [projectId]);

  return <section>
    <h3>{t.captures}{!!index?.images.size && <span>{t.historical}</span>}</h3>
    {index === undefined ? <p role="status">{t.captureLoading}</p> : !index ? <p role="alert">{t.listError}</p>
      : !index.rows.length ? <p>{t.noCaptures}</p> : <>
        <div className="project-result-captures">{index.rows.map(shot => {
          const { id, cardId, endedAt } = shot;
          const card = cards.get(cardId);
          const png = index.images.get(id);
          if (!card || !png || (zoom && zoom !== id)) return null;
          const time = t.longDate.format(Date.parse(endedAt));
          return <div key={id}>
            <button type="button" className="project-result-capture" aria-expanded={zoom === id}
              aria-label={[zoom ? t.shrink : t.enlarge, card.title, time].join(' · ')} onClick={() => setZoom(zoom ? '' : id)}>
              <img alt={card.title} src={png} onError={() => {
                setZoom('');
                setIndex(old => {
                  if (!old) return old;
                  const images = new Map(old.images);
                  images.delete(id);
                  return { ...old, images };
                });
              }} />
              <bdi>{card.title}</bdi><time dateTime={endedAt}>{time}</time>
            </button>
            {onCheck && <ReportLink shot={shot} t={t} onCheck={onCheck} />}
          </div>;
        })}</div>
        {index.images.size < Math.min(index.rows.length, 3) && <p role="status">{t.captureError}</p>}
        <Compare key={index.images.size} groups={captureSeries(index.rows.filter((row, i) => i >= 3 || index.images.has(row.id)))}
          cards={cards} t={t} onCheck={onCheck} />
        {index.moreAvailable && <p>{t.recentOnly}</p>}
      </>}
  </section>;
}
