import type { MemoryNote } from './types';

export function noteTitleKey(title: string): string {
  return title.trim().normalize('NFC').toLowerCase();
}

type Resolution = { status: 'resolved'; note: MemoryNote } | { status: 'missing' | 'ambiguous' };

/** Index the full project before filtering. Visibility must never decide between duplicate titles. */
export function wikiLinkResolver(notes: readonly MemoryNote[]) {
  const targets = new Map<string, MemoryNote | null>();
  for (const note of notes) {
    const key = noteTitleKey(note.title);
    if (key) targets.set(key, targets.has(key) ? null : note);
  }
  return (title: string): Resolution => {
    const note = targets.get(noteTitleKey(title));
    if (note === undefined) return { status: 'missing' };
    return note === null ? { status: 'ambiguous' } : { status: 'resolved', note };
  };
}

export function resolveWikiLink(title: string, notes: readonly MemoryNote[]): Resolution {
  return wikiLinkResolver(notes)(title);
}

export type MemoryBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'paragraph' | 'quote'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'code'; text: string };

const fenceStart = /^ {0,3}(`{3,}|~{3,})/;

/** A deliberately small Markdown subset. Raw HTML is always rendered as text. */
export function parseMemoryBlocks(body: string): MemoryBlock[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MemoryBlock[] = [];
  for (let index = 0; index < lines.length;) {
    const line = lines[index]!;
    if (!line.trim()) { index += 1; continue; }
    const fence = line.match(fenceStart)?.[1];
    if (fence) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length) {
        const end = lines[index]!.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/)?.[1];
        if (end?.startsWith(fence)) break;
        code.push(lines[index++]!);
      }
      if (index < lines.length) index += 1;
      blocks.push({ kind: 'code', text: code.join('\n') });
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) { blocks.push({ kind: 'heading', level: heading[1]!.length as 1 | 2 | 3, text: heading[2]! }); index += 1; continue; }
    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^[-*]\s+/.test(lines[index]!)) items.push(lines[index++]!.replace(/^[-*]\s+/, ''));
      blocks.push({ kind: 'list', items });
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^>\s?/.test(lines[index]!)) quote.push(lines[index++]!.replace(/^>\s?/, ''));
      blocks.push({ kind: 'quote', text: quote.join('\n') });
      continue;
    }
    // Always consume the current line, even for an unfinished heading such as "# ".
    const paragraph: string[] = [lines[index++]!];
    while (index < lines.length && lines[index]!.trim() && !fenceStart.test(lines[index]!) && !/^(?:#{1,3}\s|[-*]\s|>\s?)/.test(lines[index]!)) paragraph.push(lines[index++]!);
    blocks.push({ kind: 'paragraph', text: paragraph.join('\n') });
  }
  return blocks;
}

export type MemorySpan =
  | { kind: 'text' | 'code'; text: string }
  | { kind: 'link'; title: string; text: string }
  | { kind: 'strong'; children: MemorySpan[] };

/** Preview, backlinks and imports consume the same Markdown subset. Never rewrite the note body. */
export function memorySpans(text: string): MemorySpan[] {
  const spans: MemorySpan[] = [];
  const matcher = /(?<![`\\])(`+)(?!`)([\s\S]*?)(?<!`)\1(?!`)|(?<!\\)\[\[([^\[\]\n]+)\]\]|\*\*([^*\n]+)\*\*/g;
  let cursor = 0;
  for (const match of text.matchAll(matcher)) {
    const index = match.index!;
    if (index > cursor) spans.push({ kind: 'text', text: text.slice(cursor, index) });
    if (match[1]) spans.push({ kind: 'code', text: match[2]! });
    else if (match[4]) spans.push({ kind: 'strong', children: memorySpans(match[4]) });
    else if (match[3]?.trim()) spans.push({ kind: 'link', title: match[3].trim(), text: match[0] });
    else spans.push({ kind: 'text', text: match[0] });
    cursor = index + match[0].length;
  }
  if (cursor < text.length) spans.push({ kind: 'text', text: text.slice(cursor) });
  return spans;
}

export function wikiLinkTitles(body: string): string[] {
  if (!body.includes('[[')) return [];
  const titles = new Map<string, string>();
  function visit(spans: MemorySpan[]) {
    for (const span of spans) {
      if (span.kind === 'strong') visit(span.children);
      if (span.kind !== 'link') continue;
      const key = noteTitleKey(span.title);
      if (!titles.has(key)) titles.set(key, span.title);
    }
  }
  for (const block of parseMemoryBlocks(body)) {
    if (block.kind === 'code') continue;
    for (const text of block.kind === 'list' ? block.items : [block.text]) visit(memorySpans(text));
  }
  return [...titles.values()];
}

export function linkedIdsForBody(body: string, notes: readonly MemoryNote[] | ReturnType<typeof wikiLinkResolver>): string[] {
  const resolve = typeof notes === 'function' ? notes : wikiLinkResolver(notes);
  return wikiLinkTitles(body).flatMap((title) => {
    const target = resolve(title);
    return target.status === 'resolved' ? [target.note.id] : [];
  });
}
