import { useCallback, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { MAX_KNOWLEDGE_SOURCES, MAX_SEMANTIC_TASKS, type KnowledgeTarget, type SearchModel,
  type SemanticSearchRequest } from '../../shared/local-knowledge';
import type { ProjectMemoryHit } from '../../shared/project-memory-index';
import { languageLocale } from '../language';
import { shownExcerpt } from '../marked-text-language';
import { useUiLanguage } from '../ui-language';
import { knowledgeText } from './local-knowledge-language';
import { semanticText } from './local-semantic-language';

type Card = ProjectMemoryHit & { kind: 'task' };
type Preview = { projectId: string; token: number; value: Card[] | 'failed' | 'stale' };
type Comparison = { target: KnowledgeTarget } & ({ ids: string[] } | { error: string });
interface Props {
  projectId: string;
  query: string;
  short: boolean;
  refreshToken?: number;
  onRevoked: () => void;
  onResults: (hits: Array<Card & { semantic: true }>) => void;
}

function modelLabel(model: SearchModel, locale: string) {
  const gb = model.size >= 1e9;
  const size = new Intl.NumberFormat(locale, { style: 'unit', unit: gb ? 'gigabyte' : 'megabyte',
    maximumFractionDigits: 1 }).format(model.size / (gb ? 1e9 : 1e6));
  return [model.name, size, model.license].filter(Boolean).join(' · ');
}

function searchField(panel: HTMLElement) {
  return panel.closest('.local-knowledge')?.querySelector<HTMLInputElement>('input[type=search]');
}

export function LocalSemanticSearch({ projectId, query, short, refreshToken = 0, onRevoked, onResults }: Props) {
  const language = useUiLanguage();
  const t = knowledgeText(language);
  const s = semanticText(language);
  const [snapshot, setSnapshot] = useState<Preview>();
  const preview = snapshot?.projectId === projectId ? snapshot.value : 'loading';
  const checking = snapshot?.projectId !== projectId || snapshot.token !== refreshToken;
  const cards = Array.isArray(preview) ? preview : [];
  const [checked, setChecked] = useState<string[]>([]);
  const [models, setModels] = useState<SearchModel[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelName, setModelName] = useState('');
  const [device, setDevice] = useState<SemanticSearchRequest['device']>('auto');
  const [issue, setIssue] = useState('');
  const [running, setRunning] = useState(false);
  const [response, setResponse] = useState<Comparison>();
  const request = useRef<KnowledgeTarget | null>(null);
  const panel = useRef<HTMLElement>(null);
  const focusedCard = useRef<string | null>(null);
  const model = models.find(item => item.name === modelName);
  const selectable = cards.filter(card => !card.comparisonBlocked);
  const selected = selectable.filter(card => checked.includes(card.sourceId));
  const allSelected = selectable.length > 0 && selected.length === selectable.length;
  const canSearch = !checking && !!model && !!query.trim() && !short && !!selected.length;

  // Capture focus before React removes the old excerpt. Escape still works during the check.
  const trackFocus = useCallback((box: HTMLInputElement | null) => {
    if (!box) return;
    return () => {
      if (document.activeElement !== box) return;
      focusedCard.current = box.value;
      panel.current?.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    if (checking || !focusedCard.current) return;
    const id = focusedCard.current;
    focusedCard.current = null;
    const section = panel.current!;
    if (document.activeElement !== section) return;
    const boxes = section.querySelectorAll<HTMLInputElement>('input[type=checkbox]:enabled');
    (Array.from(boxes).find(box => box.value === id) ?? searchField(section))?.focus();
  }, [checking]);
  useLayoutEffect(() => {
    const section = panel.current!;
    return () => {
      if (section.contains(document.activeElement)) searchField(section)?.focus();
    };
  }, []);

  const revoke = useEffectEvent(onRevoked);
  useLayoutEffect(() => {
    let active = true;
    function failed() {
      stop(); setRunning(false); setChecked([]); setIssue('');
      setSnapshot({ projectId, token: refreshToken, value: 'failed' });
    }
    void window.studio.searchProjectMemoryIndex({ projectId, query: '', kind: 'task', activeTasksOnly: true }).then(page => {
      if (!active) return;
      if (page.status?.projectId !== projectId || page.status.localTaskComparison !== true) { failed(); revoke(); return; }
      const recent = new Map<string, Card>();
      for (const hit of page.hits) {
        if (hit.kind !== 'task' || hit.archived || !hit.sourceId || hit.cardId !== hit.sourceId ||
          hit.sessionId || hit.path || hit.gitRef || recent.has(hit.sourceId)) continue;
        recent.set(hit.sourceId, { ...hit, kind: 'task' });
        if (recent.size === MAX_SEMANTIC_TASKS) break;
      }
      const retained = selected.filter(card => {
        const next = recent.get(card.sourceId);
        return next && !next.comparisonBlocked && next.cardId === card.cardId && next.sessionId === card.sessionId &&
          next.updatedAt === card.updatedAt && next.title === card.title && next.snippet === card.snippet;
      });
      if (retained.length !== selected.length) {
        stop(); setRunning(false); setIssue(t('changed'));
      }
      setChecked(retained.map(card => card.sourceId));
      setSnapshot({ projectId, token: refreshToken, value: [...recent.values()] });
    }).catch(() => { if (active) failed(); });
    return () => { active = false; };
  }, [projectId, refreshToken]);

  function stop() {
    const target = request.current;
    request.current = null;
    if (target) void window.studio.stopLocalKnowledge(target).catch(() => undefined);
  }
  useLayoutEffect(() => {
    setRunning(false);
    return stop;
  }, [projectId, query]);

  async function checkModels() {
    setLoadingModels(true); setIssue(''); setModels([]); setModelName('');
    try {
      const available = await window.studio.localKnowledgeSearchModels();
      setModels(available);
      if (!available.length) setIssue(s('noModels'));
    } catch { setIssue(s('unavailable')); }
    finally { setLoadingModels(false); }
  }

  async function compare() {
    if (!canSearch || !model || request.current) return;
    const target = { projectId, requestId: crypto.randomUUID() };
    request.current = target;
    setRunning(true); setIssue('');
    try {
      const { ids } = await window.studio.searchLocalKnowledge({ ...target, confirmed: true, query, device,
        model: { name: model.name, digest: model.digest },
        sources: selected.map(({ kind, sourceId, title, snippet, updatedAt }) => ({ kind, sourceId, title, snippet, updatedAt })) });
      if (request.current === target) setResponse({ target, ids });
    } catch (reason) {
      if (request.current === target) setResponse({ target, error: String(reason) });
    }
  }

  // A result can arrive while a focus refresh is still validating the submitted excerpts.
  useLayoutEffect(() => {
    if (!response || checking) return;
    setResponse(undefined);
    if (request.current !== response.target) return;
    request.current = null; setRunning(false);
    if ('ids' in response) {
      const byId = new Map(selected.map(card => [card.sourceId, card]));
      const hits = [...new Set(response.ids)].slice(0, MAX_KNOWLEDGE_SOURCES).flatMap(id => {
        const card = byId.get(id);
        return card ? [{ ...card, semantic: true as const }] : [];
      });
      if (hits.length) onResults(hits);
      else setIssue(s('nothing'));
    } else {
      const code = response.error;
      if (code.includes('KNOWLEDGE_MODEL') || code.includes('KNOWLEDGE_UNAVAILABLE')) {
        setModels([]); setModelName(''); setIssue(s('unavailable'));
      } else if (code.includes('KNOWLEDGE_STALE')) {
        setSnapshot({ projectId, token: refreshToken, value: 'stale' }); setChecked([]);
      } else {
        setIssue(code.includes('KNOWLEDGE_BLOCKED') ? s('blocked') : code.includes('KNOWLEDGE_BUSY') ? t('busy') : s('failed'));
      }
    }
  }, [response, checking]);

  return <section ref={panel} tabIndex={-1} className="local-semantic-search" aria-label={s('similar')}>
    <div>
      <button type="button" className="secondary-button small" disabled={!cards.length || checking || running || loadingModels}
        onClick={() => void checkModels()}>{loadingModels ? t('loading') : s('check')}</button>
      <label>{s('device')} <select aria-label={s('device')} value={device} disabled={running}
        onChange={event => setDevice(event.target.value as SemanticSearchRequest['device'])}>
        <option value="auto">{s('auto')}</option><option value="cpu">CPU</option>
      </select></label>
    </div>
    {!!models.length && <select aria-label={s('model')} value={modelName} disabled={running}
      title={model && modelLabel(model, languageLocale(language))}
      onChange={event => { setModelName(event.target.value); setIssue(''); }}>
      <option value="">{s('model')}</option>
      {models.map(item => <option key={item.name} value={item.name}>{modelLabel(item, languageLocale(language))}</option>)}
    </select>}
    {cards.length ? <>
      <div><span>{checking ? t('loading') : <>{s('preview')} · {selected.length} / {selectable.length}</>}</span>
        <button type="button" className="text-button" disabled={checking || running || !selectable.length}
          onClick={() => setChecked(allSelected ? [] : selectable.map(card => card.sourceId))}>
          {allSelected ? s('none') : s('all')}
        </button>
      </div>
      <ul aria-label={s('preview')} aria-busy={checking}>{!checking && cards.map(card => {
        const picked = selected.includes(card);
        return <li key={card.sourceId}>
          <label><input type="checkbox" ref={trackFocus} value={card.sourceId} checked={picked} disabled={checking || running || card.comparisonBlocked}
            onChange={() => setChecked(picked ? checked.filter(id => id !== card.sourceId) : [...checked, card.sourceId])} />
            <span><bdi>{card.title}</bdi><span>{card.comparisonBlocked ? s('comparisonBlocked') : shownExcerpt(language, card)}</span></span>
          </label>
        </li>;
      })}</ul>
      <p>{s('consent')}</p>
      {(!query.trim() || short) && <p>{t('short')}</p>}
      <div>
        <button className={running ? 'secondary-button small' : 'primary-button small'} type="button"
          disabled={!running && !canSearch} onClick={() => {
            if (running) { stop(); setRunning(false); setIssue(t('stopped')); }
            else void compare();
          }}>{running ? t('stop') : s('start')}</button>
        {running && <span role="status">{s('running')}</span>}
      </div>
    </> : <p role="status">{checking ? t('loading') : Array.isArray(preview) ? s('noCards') : t(preview)}</p>}
    {issue && <p role="status">{issue}</p>}
  </section>;
}
