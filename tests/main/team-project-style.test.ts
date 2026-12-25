import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { decideDesignGuide } from '../../src/main/design-guide';
import { memberCardText, memberStartParts } from '../../src/main/team-start-package';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { teamCardFixture } from './team-card-fixture';

const harbour = { summary: 'Warmer Spielzeughafen am Abend', colours: [{ hex: '#e8b04a', name: 'Laternenlicht' }],
  shapes: 'Runde Kanten', detail: 'Wenige große Flächen', avoid: 'Rost und Schmutz', examples: [{ name: 'Inselwelt', like: 'das weiche Licht' }] };

async function fixture() {
  const f = await teamCardFixture(), cwd = f.store.project(f.projectId).path;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd, windowsHide: true });
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'Start');
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', true);
  const owner = { member: f.owner.owner, credential: f.owner.credential };
  const scope = (who: typeof f.editor) => ({ ...f.scope, expectedMemberId: who.member.id });
  const style = (who: typeof f.editor, change?: object) => f.client(who).teamStyle(scope(who), change && { ...scope(who), ...change } as never);
  const deviceId = randomUUID();
  const revision = () => f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(f.card.id) as number;
  const reserve = () => f.client(f.editor).reserveMemberRun({ ...scope(f.editor), cardId: f.card.id, deviceId, expectedRevision: revision(), mutationId: randomUUID(), coordinationVersion: 1 });
  const claim = (runId: string) => f.client(f.editor).claimMemberRun({ workspaceId: f.scope.workspaceId, projectId: f.projectId, runId, deviceId });
  const brief = () => f.client(f.editor).cardBrief({ ...scope(f.editor), cardId: f.card.id, expectedRevision: revision(), withTask: true });
  return { ...f, get store() { return f.store; }, boss: owner as unknown as typeof f.editor, scopeOf: scope, style, reserve, claim, brief };
}

it('gives the agent of every member the style that the owner chose', async () => {
  const f = await fixture();
  expect((await f.style(f.viewer)).style).toEqual({ revision: 0, card: null, off: [] });
  expect((await f.brief())?.task).not.toHaveProperty('style');
  const chosen = await f.style(f.boss, { action: 'useStyle', expectedRevision: 0, card: harbour });
  expect(chosen.style).toEqual({ revision: 1, card: { ...harbour, revision: 1 }, off: [] });
  expect((await f.style(f.viewer)).style).toEqual(chosen.style);
  expect((await f.brief())?.task?.style).toContain('Warmer Spielzeughafen am Abend');
  const { run } = await f.reserve(), claimed = await f.claim(run.id);
  const part = memberStartParts({ title: run.cardTitle, ...memberCardText(claimed.run) }).find(({ id }) => id === 'style');
  expect(part?.text).toContain('Project style v1');
  expect(part?.text).toContain('Never copy or import models');
  // The rules are a different thing and stay as they are.
  expect(claimed.run.task?.design).toBe('');
  expect(claimed.run.cardBrief).not.toContain('Project style');
});

it('lets nobody but the owner choose the style and refuses an outdated decision', async () => {
  const f = await fixture(), use = { action: 'useStyle', expectedRevision: 0, card: harbour };
  for (const who of [f.admin, f.editor, f.viewer]) await expect(f.style(who, use)).rejects.toThrow('not permitted');
  // The body names the member it is meant for. Someone else's session does not get to use it.
  for (const wrong of [{ expectedMemberId: f.editor.member.id }, { workspaceId: randomUUID() }, { projectId: randomUUID() }]) expect((await f.raw('/design-guide', { ...f.scope, ...use, ...wrong })).ok).toBe(false);
  expect((await f.style(f.boss)).style?.card).toBeNull();
  await f.style(f.boss, use);
  await expect(f.style(f.boss, use)).rejects.toThrow('Der Stil wurde gerade woanders geändert. Prüfe deine Karte und verwende sie noch einmal.');
  await expect(f.style(f.boss, { action: 'useStyle', expectedRevision: 1, card: { ...harbour, colours: 'none' } })).rejects.toThrow('Der Teamserver hat die Stilkarte abgelehnt.');
  await expect(f.style(f.boss, { action: 'useStyle', expectedRevision: 1, card: { ...harbour, avoid: 'ghp_' + 'a1B2'.repeat(9) } })).rejects.toThrow('Der Teamserver hat die Stilkarte abgelehnt.');
  const stopped = await f.style(f.boss, { action: 'stopStyle', expectedRevision: 1 });
  expect(stopped.style).toEqual({ revision: 2, card: null, off: [] });
  expect((await f.brief())?.task).not.toHaveProperty('style');
});

it('switches the style off for one shared card, for whoever starts agents or manages cards', async () => {
  const f = await fixture(), off = { action: 'cardStyle', cardId: f.card.id, on: false };
  await f.style(f.boss, { action: 'useStyle', expectedRevision: 0, card: harbour });
  await expect(f.style(f.viewer, off)).rejects.toThrow('not permitted');
  expect((await f.style(f.editor, off)).style?.off).toEqual([f.card.id]);
  expect((await f.brief())?.task).not.toHaveProperty('style');
  expect((await f.style(f.admin, { ...off, on: true })).style?.off).toEqual([]);
  expect((await f.brief())?.task?.style).toContain('Spielzeughafen');
  await expect(f.style(f.boss, { ...off, cardId: randomUUID() })).rejects.toThrow('Der Teamserver hat die Stilkarte abgelehnt.');
  f.store.updateCard({ id: f.card.id, title: 'Route' });
  f.store.db.prepare("UPDATE cards SET archived_at = '2026-12-25T08:00:00.000Z' WHERE id = ?").run(f.card.id);
  await expect(f.style(f.boss, off)).rejects.toThrow('Der Teamserver hat die Stilkarte abgelehnt.');
});

it('does not start a reserved run with a style that has changed since', async () => {
  const f = await fixture();
  await f.style(f.boss, { action: 'useStyle', expectedRevision: 0, card: harbour });
  const { run } = await f.reserve();
  await f.style(f.boss, { action: 'useStyle', expectedRevision: 1, card: { ...harbour, summary: 'Kühler Hafen am Morgen' } });
  await expect(f.claim(run.id)).rejects.toThrow('Team data changed. Reload before retrying.');
  expect(f.store.db.prepare('SELECT state FROM team_member_runs WHERE id = ?').pluck().get(run.id)).toBe('reserved');
});

it('counts the style apart from the rules and tells a server that knows none', async () => {
  const f = await fixture();
  decideDesignGuide(f.store, { projectId: f.projectId, workspaceId: f.scope.workspaceId, expectedRevision: 0, action: 'save', draft: { text: 'Klare Schrift.', requestScreenshot: false } });
  await f.style(f.boss, { action: 'useStyle', expectedRevision: 0, card: harbour });
  const snapshot = await f.client().teamDesign(f.scope);
  expect(snapshot).toMatchObject({ ownerGuide: { revision: 1, draft: { text: 'Klare Schrift.' } }, approved: null, style: { revision: 1 } });
  // Exactly what a server without this part answers.
  const old = f.client(undefined, async (input, init) => {
    const answer = await fetch(input as string, init), text = await answer.text();
    if (!String(input).endsWith('/design-guide')) return new Response(text, answer);
    const { style: _, ...rest } = JSON.parse(text);
    return new Response(JSON.stringify(rest), answer);
  });
  expect((await old.teamStyle(f.scope)).style).toBeUndefined();
  await expect(old.teamStyle(f.scope, { ...f.scope, action: 'stopStyle', expectedRevision: 1 })).rejects.toThrow('Der Teamserver hat den Stil nicht bestätigt.');
  const lying = f.client(undefined, async (input, init) => {
    const answer = await fetch(input as string, init), text = await answer.text();
    return new Response(String(input).endsWith('/design-guide') ? text.replace('#e8b04a', 'javascript') : text, answer);
  });
  await f.style(f.boss, { action: 'useStyle', expectedRevision: 2, card: harbour });
  await expect(lying.teamStyle(f.scope)).rejects.toThrow('Ungültige Stilkarte.');
});
