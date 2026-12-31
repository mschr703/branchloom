import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { addStarterRules, listReviewRules, updateReviewRule } from '../../src/main/review-rules';
import { decideRuleSuggestion, openRuleSuggestions, provenCorrection, readRules, suggestRules, toldRules, type Correction } from '../../src/main/rule-suggestions';
import { StudioStore } from '../../src/main/store';

const cleanup: Array<() => void> = [];
afterEach(() => { for (const done of cleanup.splice(0).reverse()) done(); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-rule-suggestions-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'studio.sqlite'), store = new StudioStore(file);
  cleanup.push(() => { if (store.db.open) store.close(); });
  const project = store.createProject({ name: 'Garden', path: root });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Show prices' });
  return { root, file, store, project, card, at: { projectId: project.id, cardId: card.id, sessionId: null } };
}
const said = (text: string, source: Correction['source'] = 'message'): Correction[] => [{ source, text }];
const euro = { rule: 'Preise stehen immer in Euro.', words: 'Preise bitte immer in Euro' };
const wish = said('Nein, das passt so nicht. Preise bitte immer in Euro, nicht in Dollar.');

describe('the lines of an agent about rules', () => {
  it('come out of its last message and leave the rest for the reader', () => {
    const { found, rest } = readRules('Done.\n\n- **Rule:** Preise stehen immer in Euro. | „Preise bitte immer in Euro“\n\nHandoff\nNew: Prices show euros.');
    expect(found).toEqual([euro]);
    expect(rest).toBe('Done.\n\nHandoff\nNew: Prices show euros.');
  });

  it('are at most two, and a sentence about rules is no such line', () => {
    const text = ['Rule: One. | one two three', 'Rule: Two. | two three four', 'Rule: Three. | three four five', 'The rule: keep it short.'].join('\n');
    expect(readRules(text)).toEqual({ found: [{ rule: 'One.', words: 'one two three' }, { rule: 'Two.', words: 'two three four' }], rest: 'The rule: keep it short.' });
    expect(readRules('Nothing here.\r\n')).toEqual({ found: [], rest: 'Nothing here.\r\n' });
    expect(readRules(null)).toEqual({ found: [], rest: '' });
  });

  it('can also come through the local tool, which says what is wrong with them', () => {
    expect(toldRules([euro])).toEqual([euro]);
    for (const wrong of [null, [], [euro, euro, euro], [{ rule: 'Only a rule.' }], [{ rule: '', words: 'some words here' }]]) expect(() => toldRules(wrong)).toThrow();
  });
});

describe('the words a rule rests on', () => {
  it('are found whatever the quotes, the spaces and the case are', () => {
    expect(provenCorrection('preise  bitte\nimmer in euro', wish)).toBe(wish[0]);
    expect(provenCorrection('„Preise bitte immer in Euro“', wish)).toBe(wish[0]);
    expect(provenCorrection('it’s all in euros', said("It's all in Euros"))).toBeDefined();
  });

  it('have to stand in one text of the person and say something', () => {
    expect(provenCorrection('Preise bitte immer in Franken', wish)).toBeUndefined();
    expect(provenCorrection('in', wish)).toBeUndefined();
    expect(provenCorrection('  …  ', wish)).toBeUndefined();
    expect(provenCorrection('不要用红色', said('请不要用红色。'))).toBeDefined();
  });
});

describe('a suggested project rule', () => {
  it('stays a draft with its evidence and reaches no agent', () => {
    const { store, project, card, at } = fixture();
    expect(suggestRules(store, at, [euro], wish)).toHaveLength(1);
    expect(openRuleSuggestions(store, project.id)).toMatchObject([{ projectId: project.id, body: euro.rule, words: euro.words, source: 'message', cardId: card.id, cardTitle: 'Show prices' }]);
    expect(listReviewRules(store, project.id)).toEqual([]);
  });

  it('needs words of the person', () => {
    const { store, project, at } = fixture();
    expect(suggestRules(store, at, [{ rule: 'Alles in Dollar.', words: 'alles in Dollar' }], wish)).toEqual([]);
    expect(suggestRules(store, at, [euro], [])).toEqual([]);
    expect(openRuleSuggestions(store, project.id)).toEqual([]);
  });

  it('is accepted as it is or with other words, and says where it comes from', () => {
    const { store, file, project, at } = fixture();
    const [first] = suggestRules(store, at, [euro], wish);
    expect(decideRuleSuggestion(store, { projectId: project.id, id: first!.id, accept: true, body: '  Preise stehen in Euro mit zwei Stellen.  ' }))
      .toMatchObject({ body: 'Preise stehen in Euro mit zwei Stellen.', enabled: true, sourceKind: 'correction', sourceId: first!.id, sourceLabel: euro.words });
    expect(openRuleSuggestions(store, project.id)).toEqual([]);
    store.close();
    const again = new StudioStore(file);
    cleanup.push(() => again.close());
    expect(listReviewRules(again, project.id)).toMatchObject([{ body: 'Preise stehen in Euro mit zwei Stellen.', sourceKind: 'correction' }]);
    expect(updateReviewRule(again, { projectId: project.id, id: listReviewRules(again, project.id)[0]!.id, enabled: false }).enabled).toBe(false);
  });

  it('is dismissed for good', () => {
    const { store, project, at } = fixture();
    const [first] = suggestRules(store, at, [euro], wish);
    expect(decideRuleSuggestion(store, { projectId: project.id, id: first!.id, accept: false })).toBeNull();
    expect(listReviewRules(store, project.id)).toEqual([]);
    expect(suggestRules(store, at, [euro], wish)).toEqual([]);
    expect(suggestRules(store, at, [{ rule: 'Alle Preise in Euro zeigen.', words: 'immer in Euro, nicht in Dollar' }], wish)).toHaveLength(1);
    expect(suggestRules(store, at, [{ rule: 'Euro statt Dollar.', words: 'bitte immer in Euro' }], wish)).toEqual([]);
  });

  it('is decided once and only in its own project', () => {
    const { store, project, at, root } = fixture(), path = join(root, 'other');
    mkdirSync(path);
    const other = store.createProject({ name: 'Other', path });
    const [first] = suggestRules(store, at, [euro], wish), decision = { projectId: project.id, id: first!.id, accept: true as const };
    expect(() => decideRuleSuggestion(store, { ...decision, projectId: other.id })).toThrow('nicht mehr offen');
    expect(() => decideRuleSuggestion(store, { ...decision, body: ' ' })).toThrow('1 bis 2000');
    decideRuleSuggestion(store, decision);
    expect(() => decideRuleSuggestion(store, decision)).toThrow('nicht mehr offen');
    expect(() => decideRuleSuggestion(store, null as never)).toThrow('Ungültige Projektregel');
  });

  it('does not repeat what is already a rule or already suggested', () => {
    const { store, project, at } = fixture();
    addStarterRules(store, { projectId: project.id, rules: ['Preise stehen immer in Euro'] });
    expect(suggestRules(store, at, [euro], wish)).toEqual([]);
    const other = { rule: 'Nie Dollar zeigen.', words: 'nicht in Dollar' };
    expect(suggestRules(store, at, [other, other], wish)).toHaveLength(1);
    expect(suggestRules(store, { ...at, cardId: null }, [other], wish)).toEqual([]);
  });

  it('leaves out credentials, private paths and texts that are no single short rule', () => {
    const { store, at } = fixture(), secret = 'ghp_' + 'a'.repeat(25), words = `Nimm immer den Schlüssel ${secret} dafür`;
    expect(suggestRules(store, at, [{ rule: `Nimm ${secret}.`, words: 'immer den Schlüssel' }], said(words))).toEqual([]);
    expect(suggestRules(store, at, [{ rule: 'Nimm den Schlüssel.', words }], said(words))).toEqual([]);
    expect(suggestRules(store, at, [{ rule: 'x'.repeat(301), words: euro.words }], wish)).toEqual([]);
  });

  it('gives way to newer ones when many wait', () => {
    const { store, project, at } = fixture(), texts = Array.from({ length: 12 }, (_, index) => `Bitte Punkt Nummer ${index + 10} immer beachten`);
    for (const text of texts) suggestRules(store, at, [{ rule: `${text}.`, words: text }], said(text));
    const open = openRuleSuggestions(store, project.id);
    expect(open).toHaveLength(10);
    expect(open[0]!.words).toBe(texts.at(-1));
  });

  it('outlives its card, and does not keep the card from being deleted', () => {
    const { store, project, card, at } = fixture();
    suggestRules(store, at, [euro], wish);
    store.db.prepare('DELETE FROM cards WHERE id = ?').run(card.id);
    expect(openRuleSuggestions(store, project.id)).toMatchObject([{ words: euro.words, cardId: null, cardTitle: null }]);
  });

  it('is only about the talk when the person says so, also for a rule that is there already', () => {
    const { store, project, at } = fixture();
    const suggest = (text: string) => suggestRules(store, at, [{ rule: text, words: text }], said(text))[0]!.id;
    const accept = (id: string, talkOnly?: boolean) => decideRuleSuggestion(store, { projectId: project.id, id, accept: true, ...(talkOnly !== undefined && { talkOnly }) })!;
    expect(accept(suggest('Bitte auf Deutsch antworten')).talkOnly).toBeUndefined();
    expect(accept(suggest('Bitte zuerst das Ergebnis nennen'), true).talkOnly).toBe(true);
    // The person rewrote it into words that are a rule already. What they chose on screen counts.
    const same = decideRuleSuggestion(store, { projectId: project.id, id: suggest('Bitte immer kurz antworten'), accept: true, body: 'Bitte auf Deutsch antworten', talkOnly: true })!;
    expect(same.talkOnly).toBe(true);
    expect(listReviewRules(store, project.id).map(rule => [rule.body, !!rule.talkOnly])).toEqual([['Bitte zuerst das Ergebnis nennen', true], ['Bitte auf Deutsch antworten', true]]);
  });

  it('is refused while the project has thirty rules, and stays open', () => {
    const { store, project, at } = fixture();
    const add = store.db.prepare("INSERT INTO review_rules VALUES (?, ?, ?, 1, 'starter', ?, '', '2026-12-25', '2026-12-25')");
    for (let index = 0; index < 30; index++) add.run(`rule-${index}`, project.id, `Regel ${index}`, `rule-${index}`);
    const [first] = suggestRules(store, at, [euro], wish);
    expect(() => decideRuleSuggestion(store, { projectId: project.id, id: first!.id, accept: true })).toThrow('Maximal 30');
    expect(openRuleSuggestions(store, project.id)).toHaveLength(1);
  });
});

it('keeps the rules of an older project file, which did not know corrections', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-rule-suggestions-old-')), file = join(root, 'studio.sqlite');
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const first = new StudioStore(file), project = first.createProject({ name: 'Garden', path: root });
  addStarterRules(first, { projectId: project.id, rules: ['Kurze Namen.'] });
  first.close();
  const db = new Database(file);
  const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE name = 'review_rules'").pluck().get() as string).replace(",'correction'", '').replace('review_rules', 'old_rules').replace('"', '').replace('"', '');
  db.exec(`${sql}; INSERT INTO old_rules SELECT * FROM review_rules; DROP TABLE review_rules; ALTER TABLE old_rules RENAME TO review_rules; DROP TABLE IF EXISTS rule_suggestions`);
  expect(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'review_rules'").pluck().get()).not.toContain('correction');
  db.close();
  const store = new StudioStore(file);
  cleanup.push(() => store.close());
  expect(listReviewRules(store, project.id)).toMatchObject([{ body: 'Kurze Namen.', sourceKind: 'starter' }]);
  const [found] = suggestRules(store, { projectId: project.id, cardId: null, sessionId: null }, [euro], said(wish[0]!.text, 'manager'));
  expect(decideRuleSuggestion(store, { projectId: project.id, id: found!.id, accept: true })).toMatchObject({ sourceKind: 'correction' });
});
