import { useEffect, useId, useRef, useState } from 'react';
import { BookOpen, ChevronRight } from 'lucide-react';
import { languageLocale } from '../language';
import { cardMemoryLanguage } from './card-memory-language';
import { useMemoryText } from './memory-phrases-language';
import {
  CARD_MEMORY_MAX_CHARACTERS, CARD_MEMORY_MAX_SOURCES, CARD_MEMORY_DECISION_LIMIT, cardMemoryLabels, formatCardMemory,
  type CardMemoryItem, type CardMemoryPreview, type CardMemoryRequest, type CardMemorySelection,
} from '../../shared/card-memory';
import './card-memory-picker.css';

interface Props {
  request: CardMemoryRequest;
  onChange: (selection: CardMemorySelection | null) => void;
}

const day = { day: 'numeric', month: 'short', year: 'numeric' } as const;

export function CardMemoryPicker({ request, onChange }: Props) {
  if (typeof window === 'undefined' || typeof window.studio?.previewCardMemory !== 'function' || !request.agentId) return null;
  const { projectId, cardId, agentId, prompt, query, useWorktree } = request;
  return <MemoryChoices key={JSON.stringify([projectId, cardId, agentId, prompt, query, useWorktree])} request={request} onChange={onChange} />;
}

function MemoryChoices({ request, onChange }: Props) {
  const { projectId, cardId, agentId, prompt, useWorktree } = request;
  const t = useMemoryText();
  const review = cardMemoryLanguage(t.language);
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

  const amount = (count: number) => count.toLocaleString(languageLocale(t.language));
  const text = formatCardMemory(chosen);
  const atLimit = chosen.length >= CARD_MEMORY_MAX_SOURCES;
  const count = preview?.items.length ?? 0;
  const summary = failed ? t('Nicht verfügbar') : !preview ? t('Wird geladen…')
    : chosen.length ? `${t('{0} ausgewählt', chosen.length)} · ${t('{0} Zeichen', amount(text.length))}`
    : query ? t('{0} Treffer', count) : t('{0} {0|Vorschlag|Vorschläge}', count);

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
      <BookOpen size={16} aria-hidden="true" />{t('Memory')}
      <span role="status" data-selected={chosen.length > 0}>{summary}
        {preview?.items.some(item => item.git && item.git.state !== 'unchanged') && <> · {review.label('review')}</>}
      </span>
    </summary>
    <div className="card-memory-content">
      <div className="card-memory-info">
        <span>{t('Bis zu {0} Auszüge für diesen Lauf hinzufügen.', CARD_MEMORY_MAX_SOURCES)}</span>
        {chosen.length > 0 && <button type="button" className="text-button" onClick={() => choose([])}>{t('Auswahl leeren')}</button>}
      </div>
      <form className="card-memory-search" role="search" aria-label={t('Projektwissen')}
        onSubmit={(event) => { event.preventDefault(); runSearch(search.trim()); }}>
        <input ref={searchInput} type="search" value={search} maxLength={120} aria-label={t('Memory durchsuchen')}
          placeholder={t('Notizen und Entscheidungen suchen')} onChange={(event) => { setSearch(event.currentTarget.value); setPending(null); }} />
        <button type="submit" className="secondary-button small" disabled={search.trim() === query && !failed}>
          {query && !search.trim() ? t('Vorschläge') : t('Suchen')}
        </button>
      </form>
      {pending !== null && <div className="card-memory-confirm">
        <span role="status">{t('Die bisherige Auswahl bleibt aktiv, bis du sie für die neue Suche verwirfst.')}</span>
        <button type="button" className="secondary-button small" onClick={() => runSearch(pending, true)}>{t('Auswahl verwerfen und suchen')}</button>
        <button type="button" className="text-button" onClick={() => {
          setPending(null); setSearch(query); searchInput.current?.focus();
        }}>{t('Beibehalten')}</button>
      </div>}
      {query && <div className="card-memory-info"><span>{t('Suche nach „{0}“', query)}</span>
        <button className="text-button" type="button" onClick={() => runSearch('')}>{t('Zurück zu Vorschlägen')}</button>
      </div>}
      {failed ? <p role="alert">{t('Memory konnte nicht geladen werden.')}{' '}
        <button type="button" className="text-button" onClick={() => runSearch(query)}>{t('Erneut versuchen')}</button>
      </p> : preview && <>
        {preview.items.some(item => item.git) && <div className="card-memory-info">
          <span>{review.label('compare')}</span>
          <button type="button" className="text-button" onClick={() => runSearch(query, true)}>
            {review.label(chosen.length ? 'clearRefresh' : 'refresh')}
          </button>
        </div>}
        {count ? <div className="card-memory-results" role="group" aria-label={t('Quellen für diesen Lauf')}>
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
                  <span>{t(cardMemoryLabels[item.kind])} · {Number.isFinite(stamp)
                    ? <time dateTime={item.updatedAt}>{t.date(stamp, day)}</time> : t('Datum unbekannt')}
                    {item.truncated ? ` · ${t('Auszug gekürzt')}` : ''}</span>
                  <span>{t.message(item.reason)}</span>
                  {item.git && <span className={item.git.state === 'unchanged' ? '' : 'card-memory-warning'}>
                    Git <code title={item.git.commit}>{item.git.commit.slice(0, 10)}</code>
                    {item.git.head && <> → {review.label(useWorktree ? 'worktree' : 'project')} <code title={item.git.head}>{item.git.head.slice(0, 10)}</code></>}
                    {' · '}{review.state(item.git.state)}
                    {item.git.head && item.git.state !== 'unchanged' && <> · <strong>{review.label('historical')}</strong></>}
                  </span>}
                  <span className="card-memory-excerpt">{item.excerpt}</span>
                  {item.warning && <span className="card-memory-warning">{t.message(item.warning)}</span>}
                  {tooLong && <span className="card-memory-warning">{t('Überschreitet die Grenze von {0} Zeichen.', amount(CARD_MEMORY_MAX_CHARACTERS))}</span>}
                </span>
              </span>
            </label>;
          })}
        </div> : <p>{query ? t('Keine passenden Quellen gefunden.') : t('Keine passenden Vorschläge für diesen Auftrag. Suche nach einer Notiz oder nenne sie im Auftrag mit [[Notiztitel]].')}</p>}
        {atLimit && <p role="status">{t('Für eine andere Quelle zuerst eine abwählen.')}</p>}
        {preview.limited && <p>{t('Die Vorschau ist begrenzt. Bis zu sechs Treffer aus 512 Notizen (max. 2 MB), direkten Voraussetzungen und {0} beantworteten Agentenfragen. Weitere Quellen können fehlen.', CARD_MEMORY_DECISION_LIMIT)}</p>}
        {preview.blocked > 0 && <p>{t('{0} {0|Quelle|Quellen} ausgeschlossen wegen möglicher sensibler Inhalte oder ungültiger Daten.', preview.blocked)}</p>}
      </>}
      {chosen.length > 0 && <details className="card-memory-preview">
        <summary>{t('Genauer Zusatz zum Auftrag')} · {t('{0} Zeichen', amount(text.length))}</summary>
        <pre tabIndex={0} aria-label={t('Zusatz zum Auftrag')}>{text}</pre>
      </details>}
    </div>
  </details>;
}
