import { useEffect, useId, useRef, useState } from 'react';
import { BookOpen, ChevronRight } from 'lucide-react';
import { useUiLanguage } from '../ui-language';
import { cardMemoryLanguage } from './card-memory-language';
import {
  CARD_MEMORY_MAX_CHARACTERS, CARD_MEMORY_MAX_SOURCES, CARD_MEMORY_DECISION_LIMIT, cardMemoryLabels, formatCardMemory,
  type CardMemoryItem, type CardMemoryPreview, type CardMemoryRequest, type CardMemorySelection,
} from '../../shared/card-memory';
import './card-memory-picker.css';

interface Props {
  request: CardMemoryRequest;
  onChange: (selection: CardMemorySelection | null) => void;
}

const date = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short', year: 'numeric' });
const characterLimit = CARD_MEMORY_MAX_CHARACTERS.toLocaleString('de-DE');

export function CardMemoryPicker({ request, onChange }: Props) {
  if (typeof window === 'undefined' || typeof window.studio?.previewCardMemory !== 'function' || !request.agentId) return null;
  const { projectId, cardId, agentId, prompt, query, useWorktree } = request;
  return <MemoryChoices key={JSON.stringify([projectId, cardId, agentId, prompt, query, useWorktree])} request={request} onChange={onChange} />;
}

function MemoryChoices({ request, onChange }: Props) {
  const { projectId, cardId, agentId, prompt, useWorktree } = request;
  const t = cardMemoryLanguage(useUiLanguage());
  const [query, setQuery] = useState(request.query?.trim() ?? '');
  const [search, setSearch] = useState(query);
  const [pending, setPending] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [preview, setPreview] = useState<CardMemoryPreview | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<CardMemoryItem[]>([]);
  const searchInput = useRef<HTMLInputElement>(null);
  const prefix = useId();

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const result = await window.studio.previewCardMemory({ projectId, cardId, agentId,
          ...(useWorktree ? { useWorktree } : {}), ...(prompt !== undefined ? { prompt } : {}), ...(query ? { query } : {}) });
        if (active) setPreview(result);
      } catch {
        if (active) setFailed(true);
      }
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [projectId, cardId, agentId, prompt, query, retry, useWorktree]);

  const text = formatCardMemory(chosen);
  const atLimit = chosen.length >= CARD_MEMORY_MAX_SOURCES;
  const count = preview?.items.length ?? 0;
  const summary = failed ? 'Nicht verfügbar' : !preview ? 'Wird geladen…'
    : chosen.length ? `${chosen.length} ausgewählt · ${text.length.toLocaleString('de-DE')} Zeichen`
    : query ? `${count} Treffer` : count === 1 ? '1 Vorschlag' : `${count} Vorschläge`;

  function choose(items: CardMemoryItem[]) {
    if (items.length > CARD_MEMORY_MAX_SOURCES || formatCardMemory(items).length > CARD_MEMORY_MAX_CHARACTERS) return;
    setPending(null);
    setChosen(items);
    onChange(items.length ? { query, sources: items.map(({ id, fingerprint }) => ({ id, fingerprint })) } : null);
  }

  function runSearch(next: string, discard = false) {
    if (next === query && !failed && !discard) return;
    // The host revalidates the exact search and source fingerprints at launch.
    if (chosen.length && !discard) { setPending(next); return; }
    if (chosen.length) choose([]);
    setPending(null);
    setFailed(false);
    setPreview(null);
    setSearch(next);
    if (next === query) setRetry((value) => value + 1);
    else setQuery(next);
    searchInput.current?.focus();
  }

  return <details className="card-memory-picker">
    <summary>
      <ChevronRight className="card-memory-chevron" size={14} aria-hidden="true" />
      <BookOpen size={16} aria-hidden="true" />Memory
      <span role="status" data-selected={chosen.length > 0}>{summary}
        {preview?.items.some(item => item.git && item.git.state !== 'unchanged') && <> · {t.label('review')}</>}
      </span>
    </summary>
    <div className="card-memory-content">
      <div className="card-memory-info">
        <span>Bis zu {CARD_MEMORY_MAX_SOURCES} Auszüge für diesen Lauf hinzufügen.</span>
        {chosen.length > 0 && <button type="button" className="text-button" onClick={() => choose([])}>Auswahl leeren</button>}
      </div>
      <form className="card-memory-search" role="search" aria-label="Projektwissen"
        onSubmit={(event) => { event.preventDefault(); runSearch(search.trim()); }}>
        <input ref={searchInput} type="search" value={search} maxLength={120} aria-label="Memory durchsuchen"
          placeholder="Notizen und Entscheidungen suchen" onChange={(event) => { setSearch(event.currentTarget.value); setPending(null); }} />
        <button type="submit" className="secondary-button small" disabled={search.trim() === query && !failed}>
          {query && !search.trim() ? 'Vorschläge' : 'Suchen'}
        </button>
      </form>
      {pending !== null && <div className="card-memory-confirm">
        <span role="status">Die bisherige Auswahl bleibt aktiv, bis du sie für die neue Suche verwirfst.</span>
        <button type="button" className="secondary-button small" onClick={() => runSearch(pending, true)}>Auswahl verwerfen und suchen</button>
        <button type="button" className="text-button" onClick={() => {
          setPending(null); setSearch(query); searchInput.current?.focus();
        }}>Beibehalten</button>
      </div>}
      {query && <div className="card-memory-info"><span>Suche nach „{query}“</span>
        <button className="text-button" type="button" onClick={() => runSearch('')}>Zurück zu Vorschlägen</button>
      </div>}
      {failed ? <p role="alert">Memory konnte nicht geladen werden.{' '}
        <button type="button" className="text-button" onClick={() => runSearch(query)}>Erneut versuchen</button>
      </p> : preview && <>
        {preview.items.some(item => item.git) && <div className="card-memory-info">
          <span>{t.label('compare')}</span>
          <button type="button" className="text-button" onClick={() => runSearch(query, true)}>
            {t.label(chosen.length ? 'clearRefresh' : 'refresh')}
          </button>
        </div>}
        {count ? <div className="card-memory-results" role="group" aria-label="Quellen für diesen Lauf">
          {preview.items.map((item, index) => {
            const checked = chosen.some((source) => source.id === item.id);
            const tooLong = !checked && !atLimit && formatCardMemory([...chosen, item]).length > CARD_MEMORY_MAX_CHARACTERS;
            const stamp = Date.parse(item.updatedAt);
            const id = `${prefix}-source-${index}`;
            return <label className="card-memory-source" key={item.id}>
              <input type="checkbox" checked={checked} disabled={!checked && (atLimit || tooLong || item.git?.head === null)}
                aria-labelledby={id} aria-describedby={`${id}-info`}
                onChange={() => choose(checked ? chosen.filter((source) => source.id !== item.id) : [...chosen, item])} />
              <span>
                <strong id={id}>{item.title}</strong>
                <span id={`${id}-info`} className="card-memory-description">
                  <span>{cardMemoryLabels[item.kind]} · {Number.isFinite(stamp)
                    ? <time dateTime={item.updatedAt}>{date.format(stamp)}</time> : 'Datum unbekannt'}
                    {item.truncated ? ' · Auszug gekürzt' : ''}</span>
                  <span>{item.reason}</span>
                  {item.git && <span className={item.git.state === 'unchanged' ? '' : 'card-memory-warning'}>
                    Git <code title={item.git.commit}>{item.git.commit.slice(0, 10)}</code>
                    {item.git.head && <> → {t.label(useWorktree ? 'worktree' : 'project')} <code title={item.git.head}>{item.git.head.slice(0, 10)}</code></>}
                    {' · '}{t.state(item.git.state)}
                    {item.git.head && item.git.state !== 'unchanged' && <> · <strong>{t.label('historical')}</strong></>}
                  </span>}
                  <span className="card-memory-excerpt">{item.excerpt}</span>
                  {item.warning && <span className="card-memory-warning">{item.warning}</span>}
                  {tooLong && <span className="card-memory-warning">Überschreitet die Grenze von {characterLimit} Zeichen.</span>}
                </span>
              </span>
            </label>;
          })}
        </div> : <p>{query ? 'Keine passenden Quellen gefunden.' : 'Keine passenden Vorschläge für diesen Auftrag. Suche nach einer Notiz oder nenne sie im Auftrag mit [[Notiztitel]].'}</p>}
        {atLimit && <p role="status">Für eine andere Quelle zuerst eine abwählen.</p>}
        {preview.limited && <p>Die Vorschau ist begrenzt. Bis zu sechs Treffer aus 512 Notizen (max. 2 MB), direkten Voraussetzungen und {CARD_MEMORY_DECISION_LIMIT} beantworteten Agentenfragen. Weitere Quellen können fehlen.</p>}
        {preview.blocked > 0 && <p>{preview.blocked} {preview.blocked === 1 ? 'Quelle ausgeschlossen' : 'Quellen ausgeschlossen'} wegen möglicher sensibler Inhalte oder ungültiger Daten.</p>}
      </>}
      {chosen.length > 0 && <details className="card-memory-preview">
        <summary>Genauer Zusatz zum Auftrag · {text.length.toLocaleString('de-DE')} Zeichen</summary>
        <pre tabIndex={0} aria-label="Zusatz zum Auftrag">{text}</pre>
      </details>}
    </div>
  </details>;
}
