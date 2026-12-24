// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KnowledgeAtlas } from '../../src/renderer/components/KnowledgeAtlas';
import type { AtlasData, AtlasNode } from '../../src/renderer/knowledge-atlas';
import { agentTones, groupTones, readAtlasDisplay } from '../../src/renderer/knowledge-atlas-view';
import { searchAtlas } from '../../src/renderer/knowledge-search';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const recent = new Date(Date.now() - 86_400_000).toISOString(), old = '2025-01-05T10:00:00.000Z';
const node = (kind: AtlasNode['kind'], source: string, title: string, fields: Partial<AtlasNode> = {}): AtlasNode => ({ id: `${kind}:${source}`, kind, source, title, text: '', date: recent, labels: [], ...fields });
const data: AtlasData = {
  columns: [{ id: 'todo', name: 'To do' }],
  nodes: [node('task', 'a', 'Bestellung an der Theke', { text: 'Der Gast bestellt vorn.', labels: ['Service'], column: 'todo' }), node('task', 'b', 'Theke aufräumen', { labels: ['Service'] }),
    node('task', 'c', 'Waggon lackieren', { date: old, area: 'Zug' }), node('task', 'd', 'Waggon ankoppeln', { area: 'Zug' }), node('task', 'e', 'Altes Thema', { archived: true }),
    node('run', 'r1', 'Bestellung an der Theke', { parent: 'task:a', text: 'Changed menu.ts', state: 'exited', agent: { id: 'x', name: 'Codex', kind: 'codex' } }),
    node('run', 'r2', 'Waggon ankoppeln', { parent: 'task:d', state: 'failed', agent: { id: 'y', name: 'Claude Code', kind: 'claude' } }),
    node('note', 'n', 'Wagen <b>', { text: 'Siehe [[Theke]] und $& mehr.' })],
  links: [{ from: 'task:a', to: 'run:r1', kind: 'run' }, { from: 'task:d', to: 'run:r2', kind: 'run' }, { from: 'task:a', to: 'task:b', kind: 'waits' }],
};
let host: HTMLElement, root: ReturnType<typeof createRoot>;
const open = { onOpenTask: vi.fn(), onOpenRun: vi.fn(), onOpenNote: vi.fn(), onAsk: vi.fn() };
const render = (props: Partial<Parameters<typeof KnowledgeAtlas>[0]> = {}, language: LanguagePreference = 'de') => act(async () => root.render(<UiLanguageContext.Provider value={language}>
  <KnowledgeAtlas projectId="p" data={data} {...open} {...props} /></UiLanguageContext.Provider>));
const all = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const points = () => all('[role="option"]').map(item => item.id.replace(/^.*-(?=(task|run|note):)/, ''));
const press = (element: Element | undefined | null) => act(async () => { (element as HTMLElement).click(); });
const button = (text: string) => all('button').find(item => item.textContent?.trim() === text || item.getAttribute('aria-label') === text);
const type = (text: string) => act(async () => { const field = host.querySelector<HTMLInputElement>('.atlas-search input')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text); field.dispatchEvent(new Event('input', { bubbles: true })); });
const choose = (name: string, value: string) => act(async () => { const field = all('.atlas-choice').find(item => item.firstChild?.textContent === name)!.querySelector('select')!; field.value = value; field.dispatchEvent(new Event('change', { bubbles: true })); });
const key = (name: string) => act(async () => { host.querySelector('.atlas-surface > svg')!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
const kind = (name: string) => all('.atlas-kinds label').find(item => item.textContent?.startsWith(name))!.querySelector('input')!;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // Reduced motion shows the end of every movement at once.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }));
  window.localStorage.clear(); Object.values(open).forEach(spy => spy.mockReset());
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe('knowledge map', () => {
  it('shows every source with its topics and leaves the archive out', async () => {
    await render();
    expect(points()).toEqual(['task:a', 'task:b', 'task:c', 'task:d', 'run:r1', 'run:r2', 'note:n']);
    expect(all('.atlas-groups button').map(item => item.textContent)).toEqual(['Service3', 'Zug3', 'Ohne Thema1']);
    expect(all('.atlas-region-name').map(item => item.textContent).sort()).toEqual(['Ohne Thema1', 'Service3', 'Zug3']);
    expect(all('[role="option"]').map(item => item.getAttribute('aria-label'))).toEqual(expect.arrayContaining(['Aufgabe: Bestellung an der Theke', 'Codex · Beendet · Bestellung an der Theke', 'Notiz: Wagen <b>']));
  });

  it('filters by kind, time, result and archive and says when nothing is left', async () => {
    await render();
    await press(kind('Notizen')); expect(points()).not.toContain('note:n');
    await choose('Zeitraum', '30'); expect(points()).not.toContain('task:c');
    await choose('Läufe', 'failed'); expect(points()).toEqual(['task:d', 'run:r2']);
    await press(kind('Läufe'));
    expect(host.textContent).toContain('Zu diesen Filtern passt nichts');
    await press(button('Filter zurücksetzen'));
    expect(points()).toHaveLength(7);
    await press(all('.setting-switch')[0]); expect(points()).toContain('task:e');
  });

  it('finds sources, shows what is stored and opens each kind at its place', async () => {
    await render();
    await type('bestellung');
    expect(host.querySelector('.atlas-hits p')?.textContent).toBe('1 Treffer');
    await press(all('.atlas-hits li button')[0]);
    const detail = host.querySelector('.atlas-detail')!;
    expect(detail.textContent).toContain('Der Gast bestellt vorn.');
    expect([...detail.querySelectorAll('h5')].map(item => item.textContent)).toEqual(['Lauf zu dieser Aufgabe', 'Wartet auf diese Aufgabe']);
    expect(detail.textContent).toContain('gemeinsam: Theke');
    await press(button('Aufgabe öffnen')); expect(open.onOpenTask).toHaveBeenCalledWith('a');
    await press([...detail.querySelectorAll('li button')].find(item => item.textContent?.startsWith('Codex')));
    expect(host.querySelector('.atlas-detail')?.textContent).toContain('Changed menu.ts');
    await press(button('Lauf öffnen')); expect(open.onOpenRun).toHaveBeenCalledWith('r1');
    await type('wagen <b>'); await press(all('.atlas-hits li button')[0]);
    expect(host.querySelector('.atlas-detail h3')?.textContent).toBe('Wagen <b>');
    expect(host.querySelector('.atlas-text')?.textContent).toBe('Siehe Theke und $& mehr.');
    await press(button('Notiz öffnen')); expect(open.onOpenNote).toHaveBeenCalledWith('n');
  });

  it('hands a question to the manager and only offers that where there is one', async () => {
    await render(); await type('  Warum fehlt die Kasse?  '); await press(button('Manager fragen'));
    expect(open.onAsk).toHaveBeenCalledWith('Warum fehlt die Kasse?');
    await render({ onAsk: undefined }); expect(button('Manager fragen')).toBeUndefined();
  });

  it('explores the surroundings of a source and returns', async () => {
    await render(); await type('ankoppeln'); await press(all('.atlas-hits li button')[0]); await press(button('Von hier erkunden'));
    expect(points()).toEqual(['task:c', 'task:d', 'run:r2']);
    expect(host.querySelector('.atlas-around span')?.textContent).toBe('Umgebung von „Waggon ankoppeln“');
    await press(button('Ganzes Projekt')); expect(points()).toHaveLength(7);
  });

  it('can be used with the keyboard alone', async () => {
    await render();
    const surface = host.querySelector('.atlas-surface > svg')!;
    await key('ArrowRight');
    const first = surface.getAttribute('aria-activedescendant');
    expect(first && document.getElementById(first)).toBeTruthy();
    await key('Enter'); expect(document.getElementById(first!)?.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('.atlas-detail')).toBeTruthy();
    await key('Escape'); expect(host.querySelector('.atlas-detail')).toBeNull();
    const field = host.querySelector('.atlas-field')!, before = field.getAttribute('transform');
    await key('+'); expect(field.getAttribute('transform')).not.toBe(before);
    await key('0'); expect(field.getAttribute('transform')).toBe(before);
  });

  it('zooms to a topic, lights it up and shows everything after a second click', async () => {
    await render();
    const field = host.querySelector('.atlas-field')!, before = field.getAttribute('transform'), topic = () => all('.atlas-groups button')[1]!;
    await press(topic());
    expect(field.getAttribute('transform')).not.toBe(before);
    expect(all('[data-lit][role="option"]')).toHaveLength(3);
    await press(topic()); expect(field.getAttribute('transform')).toBe(before); expect(all('[data-lit]')).toHaveLength(0);
  });

  it('remembers the display of the project and keeps the place during a refresh', async () => {
    await render(); await choose('Gruppen', 'words'); await choose('Farbe', 'agent');
    expect(readAtlasDisplay('p')).toMatchObject({ grouping: 'words', colour: 'agent' }); expect(readAtlasDisplay('q').grouping).toBeNull();
    expect(all('.atlas-legend li').map(item => item.textContent)).toEqual(['Codex', 'Claude Code']);
    await key('+');
    const place = host.querySelector('.atlas-field')!.getAttribute('transform');
    await render({ data: structuredClone(data) });
    expect(host.querySelector('.atlas-field')!.getAttribute('transform')).toBe(place);
    window.localStorage.setItem('branchloom:knowledge-map:v1:p', '{"grouping":"x","labels":5'); expect(readAtlasDisplay('p').grouping).toBeNull();
  });

  it('drops a chosen source that no longer exists', async () => {
    await render(); await type('bestellung'); await press(all('.atlas-hits li button')[0]);
    await render({ data: { ...data, nodes: data.nodes.filter(item => item.source !== 'a' && item.source !== 'r1'), links: [] } });
    expect(host.querySelector('.atlas-detail')).toBeNull();
  });

  it('says in a team what stays on other devices and opens the card of a run', async () => {
    await render({ team: true, data: { ...data, partial: true, nodes: data.nodes.map(item => ({ ...item, text: '' })) } });
    expect(host.textContent).toContain('Das Team zeigt hier nur einen Teil der Karten.');
    await type('codex'); await press(all('.atlas-hits li button')[0]);
    expect(host.querySelector('.atlas-text')?.textContent).toBe('Der Text dieses Laufs bleibt auf dem Gerät, auf dem er lief.');
    await press(button('Aufgabe öffnen')); expect(open.onOpenTask).toHaveBeenCalledWith('a'); expect(open.onOpenRun).not.toHaveBeenCalled();
  });

  it('explains an empty project', async () => {
    await render({ data: { nodes: [], links: [], columns: [] } });
    expect(host.textContent).toBe('Noch ist nichts auf der KarteAufgaben, Läufe und Notizen erscheinen hier von selbst.');
  });

  it.each([['en', 'Topics', 'Tasks'], ['fr', 'Thèmes', 'Tâches'], ['zh-CN', '主题', '任务'], ['ru', 'Темы', 'Задачи']] as const)('is written in %s', async (language, topics, tasks) => {
    await render({}, language);
    expect(host.querySelector('.atlas-controls h3')?.textContent).toBe(topics);
    expect(host.querySelector('.atlas-kinds label')?.textContent).toBe(tasks + '4');
    expect(host.textContent).not.toMatch(/Themen|Darstellung|\{n\}/);
  });
});

describe('results of the search', () => {
  const many: AtlasData = { columns: [], links: [], nodes: [...Array.from({ length: 28 }, (_, index) => node('task', 'm' + index, 'Boot ' + (index + 1))),
    node('task', 'hand', 'Steuerung am Handy', { text: 'Zwei Daumen genügen.\nDer Gast lenkt das Boot mit einem Finger.' }), node('task', 'zu', 'Boot im Archiv versenken', { archived: true })] };

  it('reaches every result and goes on where the list ended', async () => {
    await render({ data: many }); await type('Boot');
    const results = () => all('.atlas-hits li button');
    expect(host.querySelector('.atlas-hits p')?.textContent).toBe('29 Treffer'); expect(results()).toHaveLength(5);
    await press(button('20 weitere anzeigen'));
    expect(results()).toHaveLength(25); expect(document.activeElement).toBe(results()[5]);
    await press(button('4 weitere anzeigen'));
    expect(results()).toHaveLength(29); expect(document.activeElement).toBe(results()[25]);
    expect(all('.atlas-hits .text-button')).toEqual([]);
    // Another question starts with a short list again.
    await type('Boot 1'); expect(results()).toHaveLength(5);
  });

  it('shows the place in the text when the title does not say why', async () => {
    await render({ data: many }); await type('Finger');
    expect(all('.atlas-hits li button').map(item => item.textContent)).toEqual(['Steuerung am HandyDer Gast lenkt das Boot mit einem Finger.']);
    await type('Handy'); expect(host.querySelector('.atlas-hits small')).toBeNull();
  });

  it('says that filters hide the results and shows them on request', async () => {
    await render({ data: many }); await press(kind('Aufgaben')); await type('Handy');
    expect(host.querySelector('.atlas-hits p')?.textContent).toBe('Kein Treffer auf der Karte');
    await press(all('.atlas-hits .text-button').find(item => item.textContent === 'Filter zurücksetzen'));
    expect(host.querySelector('.atlas-hits p')?.textContent).toBe('1 Treffer');
    await type('Xylophon'); expect(all('.atlas-hits button').map(item => item.textContent)).toEqual(['Manager fragen']);
  });
});

it('answers a whole question by its subject words and prefers titles', () => {
  expect(searchAtlas(data.nodes, 'Wie läuft das mit der Theke?').map(item => item.source)).toEqual(['a', 'b', 'n']);
  expect(searchAtlas(data.nodes, '   ')).toEqual([]);
});
it('never gives two groups or agents the same colour', () => {
  const groups = Array.from({ length: 11 }, (_, index) => ({ id: 'g' + index, title: 'G', members: [] })), tones = [...groupTones([...groups, { id: 'rest', title: '', members: [] }]).values()];
  expect(new Set(tones.slice(0, 8)).size).toBe(8); expect(tones.slice(8)).toEqual(['rest', 'rest', 'rest']);
  expect([...agentTones(data).values()].map(agent => [agent.name, agent.tone])).toEqual([['Codex', 'slot-1'], ['Claude Code', 'slot-2']]);
});
