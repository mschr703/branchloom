import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { checkedManagerOverview, checkedManagerProposals } from '../../src/main/team-manager-response';
import type { TeamManagerGroupStatus, TeamManagerProposal, TeamManagerRunStatus } from '../../src/shared/team-manager-coordination';

const scope = { workspaceId: randomUUID(), projectId: randomUUID() };
const overview = { ...scope, canAnalyze: true, canManage: true, proposals: [], groups: [], truncated: false };
const at = new Date().toISOString();
const digest = 'bc'.repeat(32);
const waiting = (cardId: string): TeamManagerRunStatus => ({ cardId, runId: null, at: null, state: 'waiting' });
function selection(size = 2) {
  const cardIds = Array.from({ length: size }, () => randomUUID());
  return { cardIds, expectedCards: Object.fromEntries(cardIds.map((id, i) => [id, i])),
    agreement: 'Gemeinsames Format für die Übergabe prüfen.' };
}
function proposal(): TeamManagerProposal {
  return { ...selection(), reason: 'Die Karten beziehen sich auf dieselbe Schnittstelle.', source: 'evidence' };
}
function group(): TeamManagerGroupStatus {
  const pair = selection();
  return { ...pair, groupId: randomUUID(), revision: 1, locked: false, stale: false,
    expectedMessages: 0, runs: pair.cardIds.map(waiting), state: 'waiting', detail: 'Start ausstehend.' };
}
function passed(): TeamManagerGroupStatus {
  const base = group();
  return { ...base, check: { kind: 'json-fields', mappingCardId: base.cardIds[0]!, mappingFile: 'src/fields.json',
    recordsCardId: base.cardIds[1]!, recordsFile: 'data/products.json' }, state: 'passed', detail: 'Felder stimmen überein.',
    runs: base.cardIds.map((cardId) => ({ cardId, runId: randomUUID(), state: 'finished', at, digest })) };
}
const parse = (...groups: unknown[]) => checkedManagerOverview({ ...overview, groups }, scope);

it('confirms only a combined test on a specific Git head after all runs ended', () => {
  const base = group();
  const detail = 'Der gemeinsame Test war erfolgreich.';
  const combinedTest = { state: 'passed', head: 'a'.repeat(40), at, detail };
  const finished = { ...base, state: 'passed', detail, combinedTest,
    runs: base.cardIds.map((cardId) => ({ cardId, runId: randomUUID(), state: 'finished', at })) };
  expect(parse(finished).groups[0]!.combinedTest).toEqual(combinedTest);
  for (const change of [{ state: 'failed' }, { at: '2000-01-01T00:00:00.000Z' }, { head: 'main' }, { output: 'hidden' }])
    expect(() => parse({ ...finished, combinedTest: { ...combinedTest, ...change } })).toThrow();
  expect(() => parse({ ...finished, runs: base.runs })).toThrow();
});
const invalid = /Ungültige Team-Manager-Antwort/;

it('projects only bounded distinct proposals from the expected origin and detaches the public copy', () => {
  const proposals = Array.from({ length: 8 }, proposal);
  const checked = checkedManagerProposals(proposals, 'evidence');
  expect(checked).toEqual(proposals);
  proposals[0]!.expectedCards[proposals[0]!.cardIds[0]!] = 41;
  expect(checked[0]).not.toEqual(proposals[0]);
  const semantic = { ...proposal(), ...selection(8), source: 'manager' };
  expect(checkedManagerProposals([semantic], 'manager')).toEqual([semantic]);
  expect(() => checkedManagerProposals([semantic], 'evidence')).toThrow(invalid);
  expect(() => checkedManagerProposals([...proposals, proposal()], 'evidence')).toThrow(invalid);
  expect(() => checkedManagerProposals([...proposals.slice(1), proposals[1]], 'evidence')).toThrow(invalid);
});

it('accepts a proposed predecessor only on one exact model-selected pair', () => {
  const value = { ...proposal(), source: 'manager' };
  const directed = { ...value, suggestedPredecessorId: value.cardIds[0] };
  expect(checkedManagerProposals([directed], 'manager')).toEqual([directed]);
  expect(checkedManagerProposals([value], 'manager')).toEqual([value]);
  for (const id of [null, 2, '', randomUUID(), { id: value.cardIds[0] }]) {
    expect(() => checkedManagerProposals([{ ...value, suggestedPredecessorId: id }], 'manager')).toThrow(invalid);
  }
  const three = selection(3);
  expect(() => checkedManagerProposals([{ ...value, ...three, suggestedPredecessorId: three.cardIds[0] }], 'manager')).toThrow(invalid);
  expect(() => checkedManagerProposals([{ ...directed, source: 'evidence' }], 'evidence')).toThrow(invalid);
});

it('rejects unknown structure, omitted revisions, invalid IDs and unshareable text in proposed links', () => {
  const valid = proposal();
  const id = valid.cardIds[0]!;
  for (const change of [{ ...selection(1) }, { ...selection(9) }, { cardIds: [id, id] },
    { cardIds: [id, 'invalid'] }, { expectedCards: { [id]: 1 } }, { reason: ' ' }, { reason: 'x'.repeat(481) },
    { expectedCards: { ...valid.expectedCards, [id]: -1 } }, { expectedCards: { ...valid.expectedCards, [id]: 1.5 } },
    { expectedCards: { ...valid.expectedCards, [randomUUID()]: 0 } }, { expectedCards: [] },
    { reason: 'password=DO_NOT_RETURN' }, { agreement: 'x'.repeat(1201) }, { agreement: 'x\u202e' },
    { agreement: ['', 'home', 'synthetic', 'private'].join('/') }, { prompt: 'Hidden' },
  ]) expect(() => checkedManagerProposals([{ ...valid, ...change }], 'evidence')).toThrow(invalid);
  for (const bad of [null, {}, [null], Array(2)]) expect(() => checkedManagerProposals(bad, 'manager')).toThrow(invalid);
});

it('checks project, capabilities, group and card ownership, truncation and the evidence-only overview', () => {
  const pair = proposal();
  const groups = Array.from({ length: 40 }, group);
  const full = { ...overview, groups, proposals: [pair], truncated: true };
  expect(checkedManagerOverview(full, scope)).toEqual(full);
  for (const change of [{ projectId: randomUUID() }, { workspaceId: randomUUID() }, { credential: 'Hidden' },
    { truncated: 1 }, { truncated: true }, { canManage: false }, { canAnalyze: 'yes' },
    { groups: [...groups, group()] }, { groups: [groups[0], { ...group(), groupId: groups[0]!.groupId }] },
    { groups: [groups[0], { ...groups[0], groupId: randomUUID() }] },
    { proposals: [{ ...pair, source: 'manager' }] }, { groups: [groups[0]], proposals: [{ ...pair,
      cardIds: groups[0]!.cardIds, expectedCards: groups[0]!.expectedCards }] },
  ]) expect(() => checkedManagerOverview({ ...overview, ...change }, scope)).toThrow(invalid);
});

it('keeps blocked historical groups with missing cards but never accepts a wrong card revision', () => {
  const pending = group();
  const partial = { ...pending, stale: true, state: 'blocked', expectedCards: { [pending.cardIds[0]!]: 3 } };
  expect(parse(partial).groups[0]).toEqual(partial);
  for (const change of [{ stale: false }, { state: 'waiting' }, { expectedCards: { [randomUUID()]: 3 } },
    { revision: 0 }, { expectedMessages: 21 }, { expectedMessages: -1 }, { groupId: 'not-an-id' },
    { agreement: 'Bearer DO_NOT_RETURN' }, { detail: 'x'.repeat(481) }, { paths: ['private'] },
    { locked: null }, { runs: [] }, { runs: [pending.runs[1], pending.runs[1]] },
  ]) expect(() => parse({ ...partial, ...change })).toThrow(invalid);
});

it('keeps a reservation and a finished partial receipt while awaiting its partner', () => {
  const pair = passed();
  const partial = { ...pair, state: 'waiting', locked: true, runs: [pair.runs[0], waiting(pair.cardIds[1]!)] };
  const reserved = { ...group(), locked: true };
  expect(parse(partial, reserved).groups).toEqual([partial, reserved]);
  const running = { ...partial, state: 'running', runs: [pair.runs[0], {
    cardId: pair.cardIds[1], runId: randomUUID(), state: 'running', at }] };
  expect(parse(running).groups).toEqual([running]);
  expect(() => parse({ ...running, locked: false })).toThrow(invalid);
  expect(() => parse({ ...running, state: 'unchecked' })).toThrow(invalid);
  const failed = { ...running, state: 'failed', runs: [{ ...running.runs[1], cardId: pair.cardIds[0],
    runId: randomUUID(), at: null, state: 'failed' }, running.runs[1]] };
  expect(parse(failed).groups).toEqual([failed]);
});

it('requires a valid two-card check and two finished, digest-backed runs before reporting a pass', () => {
  const pair = passed();
  const first = pair.runs[0]!, last = pair.runs[1]!;
  const { check, ...withoutCheck } = pair;
  const three = selection(3);
  const third = three.cardIds[0]!;
  expect(parse(pair).groups).toEqual([pair]);
  expect(() => parse(withoutCheck)).toThrow(invalid);
  for (const change of [{ check: { ...check, mappingFile: '../unsafe.json' } },
    { check: { ...check, recordsCardId: randomUUID() } }, { check: { ...check, internal: true } },
    { check: null }, { stale: true }, { state: 'running' },
    { cardIds: [...pair.cardIds, third], expectedCards: { ...pair.expectedCards, [third]: 0 },
      runs: [...pair.runs, waiting(third)], state: 'waiting' },
  ]) expect(() => parse({ ...pair, ...change })).toThrow(invalid);
  for (const change of [{ at: null }, { at: '2026-01-02' }, { runId: null }, { runId: last.runId },
    { digest: 'short' }, { digest: undefined }, { keys: [digest] }, { state: 'running' },
    { cardId: randomUUID() }, { cardId: last.cardId },
  ]) expect(() => parse({ ...pair, runs: [{ ...first, ...change }, last] })).toThrow(invalid);
  const other = passed();
  expect(() => parse(pair, { ...other, runs: [{ ...other.runs[0], runId: last.runId }, other.runs[1]] })).toThrow(invalid);
});
