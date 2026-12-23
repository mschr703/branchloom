import type { ReactNode } from 'react';
import { memorySpans, parseMemoryBlocks, wikiLinkResolver, type MemorySpan } from '../shared/memory-links';
import type { MemoryNote } from '../shared/types';
import { useMemoryText } from './components/memory-phrases-language';
export { parseMemoryBlocks, type MemoryBlock } from '../shared/memory-links';
export { memoryMarkdownFileName, parseMemoryMarkdownFile, serializeMemoryNote } from '../shared/memory-file';

export function MemoryMarkdown({ body, notes, onOpenNote, onCreateNote }: {
  body: string; notes: readonly MemoryNote[]; onOpenNote: (id: string) => void; onCreateNote?: (title: string) => void;
}) {
  const t = useMemoryText();
  const resolve = wikiLinkResolver(notes);
  function renderSpan(span: MemorySpan, index: number): ReactNode {
    if (span.kind === 'code') return <code key={index}>{span.text}</code>;
    if (span.kind === 'strong') return <strong key={index}>{span.children.map(renderSpan)}</strong>;
    if (span.kind !== 'link') return span.text;
    const target = resolve(span.title);
    if (target.status === 'resolved') return <button className="memory-wikilink" type="button" key={index}
      onClick={() => onOpenNote(target.note.id)}>{span.text}</button>;
    if (target.status === 'ambiguous') return <span className="memory-wikilink missing ambiguous" key={index}
      title={t('Mehrere Notizen tragen diesen Titel.')}>{span.text}</span>;
    if (onCreateNote && span.title.length <= 120 && !span.title.includes('\0')) {
      const label = t('Notiz „{0}“ anlegen', span.title);
      return <button className="memory-wikilink missing" type="button" key={index} aria-label={label}
        title={label} onClick={() => onCreateNote(span.title)}>{span.text}</button>;
    }
    return <span className="memory-wikilink missing" key={index}>{span.text}</span>;
  }
  const inline = (text: string) => memorySpans(text).map(renderSpan);
  const blocks = parseMemoryBlocks(body);
  if (blocks.length === 0) return <p className="memory-preview-empty">{t('Diese Notiz hat noch keinen Text.')}</p>;
  return <div className="memory-markdown">{blocks.map((block, index) => {
    if (block.kind === 'code') return <pre key={index}><code>{block.text}</code></pre>;
    if (block.kind === 'heading') {
      const content = inline(block.text);
      if (block.level === 1) return <h1 key={index}>{content}</h1>;
      if (block.level === 2) return <h2 key={index}>{content}</h2>;
      return <h3 key={index}>{content}</h3>;
    }
    if (block.kind === 'list') return <ul key={index}>{block.items.map((item, itemIndex) => <li key={itemIndex}>{inline(item)}</li>)}</ul>;
    if (block.kind === 'quote') return <blockquote key={index}>{inline(block.text)}</blockquote>;
    return <p key={index}>{inline(block.text)}</p>;
  })}</div>;
}
