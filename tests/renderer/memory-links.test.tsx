// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { MemoryNote } from '../../src/shared/types';
import { resolveWikiLink, wikiLinkTitles } from '../../src/shared/memory-links';
import { backlinks, graphScope, layoutNetworkNotes, linkedIdsForBody, noteEdges } from '../../src/renderer/memory-graph';
import { MemoryMarkdown } from '../../src/renderer/memory-markdown';

function note(id: string, title: string, body = '', links: string[] = []): MemoryNote {
  return { id, title, body, links, tags: [], projectId: 'p', createdAt: '', updatedAt: '' };
}

it('resolves real Markdown references once and ignores escaped links, inline code and fences', () => {
  const body = ['# [[ Plan ]]', '- **See [[plan]]**', '> [[Review]]', '\\[[Escaped]] `[[Example]]`',
    '``code ` [[Snippet]]``', '  ````ts', '[[Hidden]]', '```', '[[Still hidden]]', '````',
    '~~~', '[[Sample]]', '~~~', '[[End]]', '```unclosed', '[[Unclosed]]'].join('\r\n');
  expect(wikiLinkTitles(body)).toEqual(['Plan', 'Review', 'End']);
  const source = note('s', 'Source', body, ['old-example']);
  const notes = [source, note('p', 'PLAN'), note('r', 'Review'), note('old-example', 'Example')];
  expect(linkedIdsForBody(body, notes)).toEqual(['p', 'r']);
  expect(noteEdges(notes)).toEqual([{ from: 's', to: 'p' }, { from: 's', to: 'r' }]);
  expect(backlinks(notes, 'old-example')).toEqual([]);
  expect(source.body).toBe(body);
});

it('never chooses a duplicate by array order, filtering, or a stale cached ID', () => {
  const first = note('a', 'Überblick');
  const second = note('b', ' U\u0308BERBLICK ');
  const source = note('s', 'Source', '[[Überblick]]', ['a']);
  expect(resolveWikiLink(' Überblick ', [first, second])).toEqual({ status: 'ambiguous' });
  expect(resolveWikiLink('Überblick', [second, first])).toEqual({ status: 'ambiguous' });
  expect(resolveWikiLink('Überblick', [second])).toEqual({ status: 'resolved', note: second });
  const edges = noteEdges([source, first, second]);
  expect(edges).toEqual([]);
  expect(graphScope([first, source], null, 'all', edges).edges).toEqual([]);
  expect(noteEdges([source, { ...first, title: 'Renamed' }])).toEqual([]);
  expect(noteEdges([source, { ...first, projectId: 'other' }])).toEqual([]);
});

it('keeps ID-only backlinks after a rename, scoped to the same project', () => {
  const source = note('s', 'Source', 'Older note', ['a', 'a', 's', 'other']);
  const notes = [source, note('a', 'Renamed'), { ...note('other', 'Private'), projectId: 'other-project' }];
  expect(noteEdges(notes)).toEqual([{ from: 's', to: 'a' }]);
  expect(backlinks(notes, 'a')).toEqual([source]);
});

it('combines verified direct links with current wiki links without reviving stale cached targets', () => {
  const source = { ...note('source', 'Source', '[[Review]] `[[Example]]`', ['direct', 'wiki', 'example', 'old']),
    directNoteIds: ['direct', 'source', 'foreign', 'direct'] };
  const plan = note('direct', 'Plan renamed');
  const review = note('wiki', 'Review');
  const targets = [plan, review, note('example', 'Example'), note('old', 'Old'),
    { ...note('foreign', 'Other'), projectId: 'other' }];
  const edges = (body: string) => noteEdges([{ ...source, body }, ...targets]).map((edge) => edge.to).sort();
  expect(edges(source.body)).toEqual(['direct', 'wiki']);
  expect(edges('[[Plan renamed]] [[Review]]')).toEqual(['direct', 'wiki']);
  expect(edges('[[Missing]]')).toEqual(['direct']);
  expect(edges('Example: \\[[Review]]')).toEqual(['direct']);
  expect(backlinks([source, ...targets], plan.id)).toEqual([source]);
  expect(noteEdges([source, ...targets, note('duplicate', 'REVIEW')])).toEqual([{ from: source.id, to: plan.id }]);
});

it('keeps the active note in a bounded overview and centers an isolated note', () => {
  const notes = Array.from({ length: 60 }, (_, i) => note(String(i), 'Note ' + i));
  const scope = graphScope(notes, '59', 'all');
  expect(scope.hiddenCount).toBe(10);
  expect(scope.notes).toContain(notes[59]);
  expect(layoutNetworkNotes(notes.slice(0, 1), [])).toMatchObject([{ x: 320, y: 200 }]);
  for (let count = 2; count < 8; count++) {
    const nodes = layoutNetworkNotes(notes.slice(0, count), []);
    for (const a of nodes) for (const b of nodes) {
      if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(38);
    }
  }
});

it('opens one exact link or starts a named draft on click without creating ambiguous notes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const open = vi.fn();
  const draft = vi.fn();
  try {
    const notes = [note('p', 'Plan'), note('a', 'Duplicate'), note('b', 'DUPLICATE')];
    await act(async () => { root.render(<MemoryMarkdown body={'**[[Plan]]** [[ New idea ]] [[Duplicate]] `[[Plan]]`'}
      notes={notes} onOpenNote={open} onCreateNote={draft} />); });
    expect(draft).not.toHaveBeenCalled();
    expect(host.querySelectorAll('button')).toHaveLength(2);
    expect(host.querySelector('code')?.textContent).toBe('[[Plan]]');
    expect(host.querySelector('.ambiguous')?.textContent).toBe('[[Duplicate]]');
    host.querySelector<HTMLButtonElement>('strong button')!.click();
    expect(open).toHaveBeenCalledWith('p');
    host.querySelector<HTMLButtonElement>('button.missing')!.click();
    expect(draft).toHaveBeenCalledWith('New idea');
    expect(open).toHaveBeenCalledTimes(1);
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});
