import type { LanguagePreference } from '../language';
import { boardLabels } from '../board-language';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
interface TraceLine { id: string; path: string }
interface Prerequisite { prerequisiteCardId: string; prerequisiteTitle: string; status: string }
interface TraceLayout { lines: TraceLine[]; hidden: Prerequisite[] }
interface TraceCard { id: string; title: string; runGate?: { dependencies: readonly Pick<Prerequisite, 'prerequisiteCardId' | 'status'>[] } | null }

function cardAtEvent(event: Event): string | null {
  const target = event.target;
  return target instanceof Element ? target.closest<HTMLElement>('.board-card-wrap[data-card-id]')?.dataset.cardId ?? null : null;
}

function cardIsVisible(element: HTMLElement): boolean {
  let bounds = element.getBoundingClientRect();
  if (bounds.width === 0 || bounds.height === 0) return false;
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (!/(auto|scroll|hidden|clip)/.test(style.overflow + style.overflowX + style.overflowY)) continue;
    const clip = parent.getBoundingClientRect();
    bounds = {
      ...bounds,
      left: Math.max(bounds.left, clip.left), right: Math.min(bounds.right, clip.right),
      top: Math.max(bounds.top, clip.top), bottom: Math.min(bounds.bottom, clip.bottom),
    } as DOMRect;
    if (bounds.right <= bounds.left || bounds.bottom <= bounds.top) return false;
  }
  return bounds.right > 0 && bounds.bottom > 0 && bounds.left < innerWidth && bounds.top < innerHeight;
}

/** The same short, directional link in both boards. Keep the line out of the card text. */
export function tracePath(source: DOMRect, target: DOMRect): string {
  const y1 = source.top + source.height / 2, y2 = target.top + target.height / 2;
  if (source.right <= target.left || target.right <= source.left) {
    const right = source.right <= target.left;
    const a = right ? source.right : source.left, b = right ? target.left - 2 : target.right + 2;
    const bend = (b - a) * .52;
    return 'M ' + a + ' ' + y1 + ' C ' + (a + bend) + ' ' + y1 + ', ' + (b - bend) + ' ' + y2 + ', ' + b + ' ' + y2;
  }
  const down = y2 >= y1, gap = down ? target.top - source.bottom : source.top - target.bottom;
  // Adjacent cards only need a short vertical connector, not a detour around the column.
  if (gap >= 7 && gap < 50) {
    const x = Math.round((Math.max(source.left, target.left) + Math.min(source.right, target.right)) / 2);
    return 'M ' + x + ' ' + (down ? source.bottom : source.top) + ' V ' + (down ? target.top - 1 : target.bottom + 1);
  }
  const left = Math.min(source.left, target.left) >= 14;
  const a = left ? source.left : source.right, b = left ? target.left : target.right;
  const gutter = left ? Math.min(a, b) - 10 : Math.max(a, b) + 10;
  const d = down ? 8 : -8;
  return 'M ' + a + ' ' + y1 + ' Q ' + gutter + ' ' + y1 + ' ' + gutter + ' ' + (y1+d) +
    ' V ' + (y2-d) + ' Q ' + gutter + ' ' + y2 + ' ' + (b + (left ? -1 : 1)) + ' ' + y2;
}

export function BoardDependencyTrace({ language = 'de', projectId, cards, shared = false, onOpenCard }: { language?: LanguagePreference; projectId: string; cards: TraceCard[]; shared?: boolean; onOpenCard: (id: string) => void }) {
  const t = boardLabels(language);
  const [focusedCardId, setFocusedCardId] = useState<string | null>(null);
  const [dependencies, setDependencies] = useState<Prerequisite[]>([]);
  const [dependencyIndex, setDependencyIndex] = useState(0);
  const [layout, setLayout] = useState<TraceLayout>({ lines: [], hidden: [] });
  const selectedDependency = dependencies[dependencyIndex] ?? null;

  useEffect(() => {
    const board = document.querySelector('.board-page');
    if (!board) return;
    const show = (event: Event) => setFocusedCardId(cardAtEvent(event));
    const leave = (event: Event) => {
      const next = (event as MouseEvent).relatedTarget;
      if (next instanceof Element && next.closest('.board-card-wrap[data-card-id]')?.getAttribute('data-card-id') === cardAtEvent(event)) return;
      setFocusedCardId(next instanceof Element ? next.closest<HTMLElement>('.board-card-wrap[data-card-id]')?.dataset.cardId ?? null : null);
    };
    board.addEventListener('pointerover', show);
    board.addEventListener('pointerout', leave);
    board.addEventListener('focusin', show);
    board.addEventListener('focusout', leave);
    return () => {
      board.removeEventListener('pointerover', show);
      board.removeEventListener('pointerout', leave);
      board.removeEventListener('focusin', show);
      board.removeEventListener('focusout', leave);
    };
  }, [projectId]);

  useEffect(() => {
    let current = true;
    setDependencies([]);
    setDependencyIndex(0);
    if (focusedCardId && cards.some((card) => card.id === focusedCardId)) {
      if (shared) {
        const card = cards.find(c => c.id === focusedCardId);
        setDependencies((card?.runGate?.dependencies ?? []).filter(d => d.status === 'blocked').map(d => ({
          ...d, prerequisiteTitle: cards.find(c => c.id === d.prerequisiteCardId)?.title || '#' + d.prerequisiteCardId.slice(0, 6),
        })));
        return;
      }
      void window.studio.cardRunGate(focusedCardId).then((gate) => {
        if (current && gate.projectId === projectId && gate.cardId === focusedCardId) setDependencies(gate.dependencies.filter((dependency) => dependency.status === 'blocked'));
      }).catch(() => { if (current) setDependencies([]); });
    }
    return () => { current = false; };
  }, [focusedCardId, projectId, cards, shared]);

  useEffect(() => {
    if (!focusedCardId || !selectedDependency) { setLayout({ lines: [], hidden: [] }); return; }
    const target = document.getElementById(`board-card-${focusedCardId}`);
    if (!target) { setLayout({ lines: [], hidden: [] }); return; }
    const update = () => {
      const targetBounds = target.getBoundingClientRect();
      if (targetBounds.width && !cardIsVisible(target)) { setLayout({ lines: [], hidden: [] }); return; }
      const lines: TraceLine[] = [];
      const hidden: Prerequisite[] = [];
      for (const dependency of [selectedDependency]) {
        const source = document.getElementById(`board-card-${dependency.prerequisiteCardId}`);
        if (!(source instanceof HTMLElement) || !cardIsVisible(source)) { hidden.push(dependency); continue; }
        const sourceBounds = source.getBoundingClientRect();
        lines.push({
          id: dependency.prerequisiteCardId,
          path: tracePath(sourceBounds, targetBounds),
        });
      }
      setLayout({ lines, hidden });
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => { window.removeEventListener('scroll', update, true); window.removeEventListener('resize', update); };
  }, [focusedCardId, selectedDependency, cards]);

  useEffect(() => {
    const source = selectedDependency ? document.getElementById(`board-card-${selectedDependency.prerequisiteCardId}`) : null;
    source?.classList.add('dependency-source');
    return () => source?.classList.remove('dependency-source');
  }, [selectedDependency, cards]);

  const targetWrap = focusedCardId ? document.querySelector<HTMLElement>('.board-card-wrap[data-card-id="' + focusedCardId + '"]') : null;
  return <>
    {layout.lines.length ? createPortal(<svg className="board-dependency-overlay" aria-hidden="true" width="100%" height="100%">
      <defs><marker id="board-dependency-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M 2 1 L 7 5 L 2 9" /></marker></defs>
      {layout.lines.map((line) => <g key={line.id}>
        <path className="board-dependency-line" d={line.path} markerEnd="url(#board-dependency-arrow)" />
        <path className="board-dependency-pulse" d={line.path} pathLength={100} />
      </g>)}
    </svg>, document.body) : null}
    {targetWrap && layout.hidden.length ? createPortal(<div className="board-dependency-hidden" role="note"><span>{t('needed')}</span>{layout.hidden.map((dependency) => <button key={dependency.prerequisiteCardId} type="button" onClick={() => onOpenCard(dependency.prerequisiteCardId)}>{dependency.prerequisiteTitle} ↗</button>)}</div>, targetWrap) : null}
    {targetWrap && dependencies.length > 1 ? createPortal(<div className="board-dependency-nav" role="group" aria-label={t('choosePredecessor')}><span>{t('predecessor', dependencyIndex + 1, dependencies.length)}</span><button type="button" aria-label={t('previous')} onClick={() => setDependencyIndex((index) => (index - 1 + dependencies.length) % dependencies.length)}>‹</button><button type="button" aria-label={t('next')} onClick={() => setDependencyIndex((index) => (index + 1) % dependencies.length)}>›</button></div>, targetWrap) : null}
  </>;
}
