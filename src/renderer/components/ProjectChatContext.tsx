import { useState } from 'react';
import type { LanguagePreference } from '../language';
import type { ProjectChatReply } from '../../shared/project-chat';
import type { ProjectMemoryHit } from '../../shared/project-memory-index';

const texts = {
  de: ['An den Agenten gesendet', 'Quellen', 'Nachrichten', 'Zitiert', 'Archiviert', 'Quellen filtern', 'Weitere anzeigen', 'Keine Treffer'],
  en: ['Sent to the agent', 'Sources', 'Messages', 'Cited', 'Archived', 'Filter sources', 'Show more', 'No results'],
  fr: ['Envoyé à l’agent', 'Sources', 'Messages', 'Cité', 'Archivé', 'Filtrer les sources', 'Afficher plus', 'Aucun résultat'],
  'zh-CN': ['已发给智能体', '来源', '消息', '已引用', '已归档', '筛选来源', '显示更多', '没有结果'],
  ru: ['Передано агенту', 'Источники', 'Сообщения', 'Цитируется', 'В архиве', 'Фильтр источников', 'Показать ещё', 'Ничего не найдено'],
} as const;

export function ProjectChatContext({ language, supplied, cited, kinds }: {
  language: LanguagePreference; supplied: NonNullable<ProjectChatReply['supplied']>;
  cited: ProjectMemoryHit[]; kinds: Record<ProjectMemoryHit['kind'], string>;
}) {
  const t = texts[language];
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(12);
  const [open, setOpen] = useState(false);
  const q = query.trim().toLocaleLowerCase();
  const matches = !open ? [] : !q ? supplied.items : supplied.items.filter(hit =>
    [hit.title, hit.column, hit.sourceId, hit.snippet, hit.gitRef, kinds[hit.kind]].some(s => s?.toLocaleLowerCase().includes(q)));
  const citedKeys = new Set(cited.map(hit => hit.kind + ':' + hit.sourceId));
  if (!supplied.items.length) return <small className="project-chat-provided">
    {t[0]} · {t[2]} {supplied.messages} · {t[1]} 0
  </small>;
  return <details className="project-chat-provided" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t[0]} · {supplied.items.length}{supplied.totalCards && <> / {supplied.totalCards}</>}</summary>
    {open && <>
      <small>{t[1]} {supplied.items.length} · {t[3]} {citedKeys.size} · {t[2]} {supplied.messages}</small>
      {supplied.items.length > 12 && <input type="search" aria-label={t[5]} placeholder={t[5]} value={query} maxLength={100}
        onChange={event => { setQuery(event.target.value); setLimit(12); }} />}
      {!matches.length && <p role="status">{t[7]}</p>}
      <ol>{matches.slice(0, limit).map(hit => {
        const key = hit.kind + ':' + hit.sourceId;
        return <li key={key}><span>{[kinds[hit.kind], hit.column, hit.archived && t[4],
          hit.gitRef?.slice(0, 9), citedKeys.has(key) && t[3]].filter(Boolean).join(' · ')}</span>
          <strong>{hit.title}</strong><p dir="auto">{hit.snippet}</p>
          <code className="project-chat-source-id">{key}</code>
        </li>;
      })}</ol>
      {matches.length > limit && <button type="button" className="text-button" onClick={() => setLimit(n => n + 12)}>{t[6]}</button>}
    </>}
  </details>;
}
