import { memorySpans, parseMemoryBlocks, type MemorySpan } from '../../shared/memory-links';
import './card-text.css';

function span(item: MemorySpan, index: number) {
  if (item.kind === 'code') return <code key={index}>{item.text}</code>;
  if (item.kind === 'strong') return <strong key={index}>{item.children.map(span)}</strong>;
  return item.text;
}
const inline = (text: string) => memorySpans(text).map(span);
const TASK = /^\[([ xX])\]\s+(.*)$/s;

const plain = (text: string): string => memorySpans(text).map(item => item.kind === 'strong' ? item.children.map(child => 'text' in child ? child.text : '').join('') : item.text).join('');
/** The start of a description for a tile or a table row, without formatting marks. */
export function cardExcerpt(text: string): string {
  return parseMemoryBlocks(text.slice(0, 400)).flatMap(block => block.kind === 'list' ? block.items.map(item => plain(item.replace(TASK, '$2')))
    : block.kind === 'code' ? [block.text] : [plain(block.text)]).join(' ').replace(/\s+/g, ' ').trim();
}

/** A card description as people read it. Only headings, lists, quotes, code and bold are formatted, everything else stays text. */
export function CardText({ text }: { text: string }) {
  return <div className="card-text" dir="auto">{parseMemoryBlocks(text).map((block, index) => {
    if (block.kind === 'code') return <pre key={index}><code>{block.text}</code></pre>;
    if (block.kind === 'heading') { const Heading = ([, 'h4', 'h5', 'h6'] as const)[block.level]!; return <Heading key={index}>{inline(block.text)}</Heading>; }
    if (block.kind === 'quote') return <blockquote key={index}>{inline(block.text)}</blockquote>;
    if (block.kind !== 'list') return <p key={index}>{inline(block.text)}</p>;
    return <ul key={index}>{block.items.map((item, at) => {
      const task = TASK.exec(item);
      return task ? <li key={at} className="is-task"><input type="checkbox" disabled checked={task[1] !== ' '} readOnly aria-label={task[2]} /><span>{inline(task[2]!)}</span></li>
        : <li key={at}>{inline(item)}</li>;
    })}</ul>;
  })}</div>;
}
