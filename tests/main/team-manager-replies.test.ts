import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { DiscussionActivityStore } from '../../src/main/team-typing';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient, checkedTeamManagerReplySource } from '../../src/main/team-remote-client';
import { installTeamManagerReplies, listTeamManagerReplies, requestTeamManagerReply,
  teamManagerReplySource } from '../../src/main/team-manager-replies';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { saveTeamCoordination } from '../../src/main/team-coordination';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { listTeamProjectMessages, postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { TEAM_WHITEBOARD_AI_MESSAGE_PREFIX } from '../../src/shared/team-whiteboard-ai';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  setTeamProjectAccess } from '../../src/main/team-workspace';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manager-replies-test-'));
  const git = (args: string[]) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(String(result.stderr));
  };
  git(['init', '-q']);
  git(['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '--allow-empty', '-qm', 'base']);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  installTeamManagerReplies(store.db);
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
    projectId: project.id, ownerName: 'Owner' });
  const member = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret,
    'Colleague');
  const agent = store.saveAgent({ name: 'Synthetic Codex', kind: 'codex',
    command: process.execPath, args: [], model: null, enabled: true });
  saveTeamManagerSettings(store, { credential: owner.credential, expectedRevision: 0,
    agentId: agent.id, model: null, effort: 'medium', initiative: 'attentive' });
  const first = postTeamProjectMessage(store, { credential: member.credential, projectId: project.id,
    mutationId: randomUUID(), body: 'We need a review of the proposed navigation.' }).message;
  const second = postTeamProjectMessage(store, { credential: owner.credential, projectId: project.id,
    mutationId: randomUUID(), body: 'Can we split the scope for this task?' }).message;
  const dispose = () => { store.close(); rmSync(root, { recursive: true, force: true }); };
  return { root, store, project, owner, member, agent, first, second, dispose };
}

it('shows manager activity only while the matching team reply is executing and clears it on failure', async () => {
  const f = fixture();
  const active = new DiscussionActivityStore();
  const read = (topic: string | null) => active.read(f.store, f.member.credential, f.project.id, topic, Date.now());
  try {
    const card = f.store.createCard({ projectId: f.project.id, columnId: f.store.snapshot(f.project.id).columns[0]!.id,
      title: 'Review navigation' });
    const source = postTeamProjectMessage(f.store, { credential: f.member.credential, projectId: f.project.id,
      topicCardId: card.id, mutationId: randomUUID(), body: 'Review the menu.' }).message;
    expect(read(card.id).manager).toBe(false);
    const during: boolean[] = [];
    await expect(requestTeamManagerReply(f.store, { credential: f.owner.credential,
      projectId: f.project.id, sourceMessageId: source.id, mutationId: randomUUID(), question: 'What did we discuss?' },
      async () => {
        during.push(read(card.id).manager, read(null).manager);
        throw Error('Synthetic stop');
      })).rejects.toThrow();
    expect(during).toEqual([true, false]);
    expect(read(card.id).manager).toBe(false);
  } finally { f.dispose(); }
});

it('persists a cited read-only reply, allows another reader, and idempotently retries without another model call', async () => {
  const f = fixture();
  const execute = vi.fn(async (invocation: { executable: string; args: string[]; cwd: string;
    outputPath: string; stdin?: string }) => {
    expect(invocation.executable).toBe(process.execPath);
    expect(invocation.args).toContain('--ignore-user-config');
    expect(invocation.args).toContain('--ephemeral');
    expect(invocation.args.slice(invocation.args.indexOf('--sandbox'),
      invocation.args.indexOf('--sandbox') + 2)).toEqual(['--sandbox', 'read-only']);
    expect(invocation.cwd).not.toBe(f.root);
    expect(invocation.stdin).toContain(f.first.body);
    expect(invocation.stdin).toContain(f.second.body);
    expect(invocation.stdin).not.toContain(f.root);
    expect(invocation.stdin).not.toContain(f.owner.credential);
    writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'First clarify the navigation scope.',
      citedMessageIds: [f.first.id, f.second.id] }));
  });
  try {
    const input = { credential: f.owner.credential, projectId: f.project.id,
      sourceMessageId: f.second.id, question: 'What should the team clarify next?', mutationId: randomUUID() };
    const first = await requestTeamManagerReply(f.store, input, execute);
    expect(first.repeated).toBe(false);
    expect(first.reply).toMatchObject({ projectId: f.project.id, sourceMessageId: f.second.id,
      body: 'First clarify the navigation scope.', citedMessageIds: [f.first.id, f.second.id],
      agentId: f.agent.id, agentName: f.agent.name, topicCardId: null });
    expect(listTeamManagerReplies(f.store, { credential: f.member.credential, projectId: f.project.id,
      topicCardId: null })).toEqual([first.reply]);
    expect(await requestTeamManagerReply(f.store, input, execute)).toMatchObject({ repeated: true, reply: first.reply });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(f.store.db.prepare('SELECT COUNT(*) AS count FROM team_project_messages').get())
      .toEqual({ count: 2 });
  } finally { f.dispose(); }
});

it('guards the manager seen by a member before execution and replays saved answers after a change', async () => {
  const f = fixture();
  const execute = vi.fn(async (invocation: { outputPath: string }) => {
    writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'First clarify the navigation scope.',
      citedMessageIds: [f.first.id] }));
  });
  const coordinator = new TeamCoordinatorHttp(f.store, undefined, Date.now, undefined, execute);
  try {
    const base = await coordinator.start();
    const credentials = new TeamConnectionStore(f.root, secure);
    await credentials.save({ workspaceId: f.owner.workspaceId, memberId: f.member.member.id,
      displayName: f.member.member.displayName, role: 'developer', credential: f.member.credential, coordinatorUrl: base });
    const client = new TeamRemoteClient(credentials, new TeamJoinAttemptStore(f.root, secure));
    const settings = { credential: f.owner.credential, agentId: f.agent.id, model: null,
      effort: null, initiative: 'attentive' as const, memberQuestionsEnabled: true };
    saveTeamManagerSettings(f.store, { ...settings, expectedRevision: 1 });
    const input = { workspaceId: f.owner.workspaceId, expectedMemberId: f.member.member.id, projectId: f.project.id, sourceMessageId: f.first.id,
      mutationId: randomUUID(), question: 'What next?', expectedManagerId: f.agent.id, expectedManagerRevision: 2 };
    for (const invalid of [{ expectedManagerRevision: undefined }, { expectedManagerId: undefined },
      { expectedManagerRevision: -1 }, { expectedManagerId: 'invalid' }, { expectedManagerRevision: 1.5 }]) {
      await expect(client.requestTeamManagerReply({ ...input, ...invalid })).rejects.toThrow('Invalid team manager reply');
      const response = await fetch(`${base}/v1/projects/${f.project.id}/discussion/manager-replies`, {
        method: 'POST', headers: { Authorization: `Bearer ${f.member.credential}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...input, ...invalid }),
      });
      expect(response.status).toBe(400);
    }
    await expect(client.requestTeamManagerReply({ ...input, expectedManagerId: randomUUID() }))
      .rejects.toThrow('Manager-Auswahl hat sich geändert');
    await expect(client.requestTeamManagerReply({ ...input, expectedManagerRevision: 1 }))
      .rejects.toThrow('Manager-Auswahl hat sich geändert');
    expect(execute).not.toHaveBeenCalled();
    expect(f.store.db.prepare('SELECT COUNT(*) AS count FROM team_manager_reply_attempts').get()).toEqual({ count: 0 });
    const saved = await client.requestTeamManagerReply(input);
    expect(saved.reply.agentId).toBe(f.agent.id);
    const replacement = f.store.saveAgent({ name: 'Other manager', kind: 'codex', command: process.execPath,
      args: [], enabled: true, model: null });
    saveTeamManagerSettings(f.store, { ...settings, agentId: replacement.id, expectedRevision: 2 });
    expect(await client.requestTeamManagerReply(input)).toMatchObject({ repeated: true, reply: saved.reply });
    await expect(client.requestTeamManagerReply({ ...input, mutationId: randomUUID() }))
      .rejects.toThrow('Manager-Auswahl hat sich geändert');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(f.store.db.prepare('SELECT COUNT(*) AS count FROM team_manager_reply_attempts').get()).toEqual({ count: 1 });
  } finally { await coordinator.close(); f.dispose(); }
});

it.each([
  'Was ist bisher im Projekt geplant, besonders bei Planning card 0?',
  'hey was haben wir in dem projekt eigentlich',
])('supplies the authorized catalog and saves cited card snapshots for "%s"', async (question) => {
  const f = fixture();
  try {
    const columnId = f.store.snapshot(f.project.id).columns[0]!.id;
    const cards = Array.from({ length: 30 }, (_, index) => f.store.createCard({ projectId: f.project.id,
      columnId, title: `Planning card ${index}`, description: `Host-only detail ${index}` }));
    const result = await requestTeamManagerReply(f.store, { credential: f.owner.credential,
      projectId: f.project.id, sourceMessageId: f.second.id,
      question, mutationId: randomUUID() }, async (call) => {
      expect(call.stdin).toContain(cards[0]!.id);
      expect(call.stdin).toContain(cards.at(-1)!.id);
      expect(call.stdin).not.toContain('Host-only detail');
      const catalog = JSON.parse(call.stdin!.split('Project cards (30, complete compact inventory): ')[1]!.split('\n\n')[0]!) as
        Array<{ id: string; detailsIncluded: boolean }>;
      expect(catalog.map((card) => card.id)).toEqual(cards.map((card) => card.id));
      expect(catalog.filter((card) => card.detailsIncluded)).toHaveLength(20);
      if (question.includes('Planning card 0')) expect(catalog[0]!.detailsIncluded).toBe(true);
      expect(catalog.slice(1).some((card) => !card.detailsIncluded)).toBe(true);
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'The first card is planned.',
        citedMessageIds: [f.second.id], citedCardIds: [cards[0]!.id] }));
    });
    expect(result.reply.citedCards).toMatchObject([{ id: cards[0]!.id, title: cards[0]!.title }]);
    expect(f.store.snapshot(f.project.id).cards).toHaveLength(cards.length);
  } finally { f.dispose(); }
});

it('answers a project change question from current shared links and looks again when the agreement changes', async () => {
  const f = fixture();
  try {
    const projectId = f.project.id, columnId = f.store.snapshot(projectId).columns[0]!.id;
    const [a, b] = ['Automat', 'Kontostand'].map(title => f.store.createCard({ projectId, columnId, title,
      description: 'Private implementation' }).id);
    setCardRunDependencies(f.store, { cardId: b!, prerequisiteCardIds: [a!] });
    const command = { projectId, workspaceId: f.owner.workspaceId, credential: f.owner.credential,
      cardIds: [a!, b!], cardId: a!, agreement: 'Private agreement', groupId: null, expectedRevision: 0 };
    const group = saveTeamCoordination(f.store, command).group!;
    const input = { projectId, credential: f.owner.credential, sourceMessageId: f.second.id,
      question: 'Was wurde zuletzt geändert?', mutationId: randomUUID() };
    let looks = 0;
    const { reply } = await requestTeamManagerReply(f.store, input, async call => {
      const memory = JSON.parse(call.stdin!.split('Project memory: ')[1]!.split('\n')[0]!);
      expect(memory.latest).toEqual(expect.arrayContaining([a, b]));
      expect(memory.dependencies).toEqual([{ cardId: b, requires: a }]);
      expect(memory.agreements).toEqual([{ cards: [a, b], revision: ++looks, stale: false, openQuestions: 0 }]);
      expect(call.stdin).not.toMatch(/Private agreement|Private implementation/);
      if (looks === 1) saveTeamCoordination(f.store, { ...command, expectedRevision: 1, groupId: group.id, agreement: 'Changed' });
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Die Karten sind verbunden.',
        citedMessageIds: [f.second.id], citedCardIds: [a, b] }));
    });
    expect(looks).toBe(2);
    expect(reply.citedCards!.map(card => card.id)).toEqual([a, b]);
  } finally { f.dispose(); }
});

it('rejects a project overview without card evidence and invented card citations', async () => {
  const f = fixture();
  try {
    const columnId = f.store.snapshot(f.project.id).columns[0]!.id;
    f.store.createCard({ projectId: f.project.id, columnId, title: 'Actual plan', description: '' });
    const input = { credential: f.owner.credential, projectId: f.project.id,
      sourceMessageId: f.second.id, question: 'Was ist im Projekt geplant?' };
    await expect(requestTeamManagerReply(f.store, { ...input, mutationId: randomUUID() }, async (call) => {
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'A plan exists.', citedMessageIds: [f.second.id] }));
    })).rejects.toThrow('did not cite');
    await expect(requestTeamManagerReply(f.store, { ...input, mutationId: randomUUID() }, async (call) => {
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'An invented plan exists.',
        citedMessageIds: [f.second.id], citedCardIds: [randomUUID()] }));
    })).rejects.toThrow('did not cite');
  } finally { f.dispose(); }
});

it('drops a manager overview if a cited planning card keeps changing during generation', async () => {
  const f = fixture();
  let changes = 0;
  try {
    const card = f.store.createCard({ projectId: f.project.id,
      columnId: f.store.snapshot(f.project.id).columns[0]!.id, title: 'Initial plan', description: '' });
    await expect(requestTeamManagerReply(f.store, { credential: f.owner.credential,
      projectId: f.project.id, sourceMessageId: f.second.id,
      question: 'Was ist bisher im Projekt geplant?', mutationId: randomUUID() }, async (call) => {
      f.store.updateCard({ id: card.id, title: `Changed plan ${++changes}` });
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'The initial plan exists.',
        citedMessageIds: [f.second.id], citedCardIds: [card.id] }));
    })).rejects.toThrow('Team cards changed');
    expect(changes).toBe(2);
    expect(listTeamManagerReplies(f.store, { credential: f.owner.credential,
      projectId: f.project.id, topicCardId: null })).toEqual([]);
  } finally { f.dispose(); }
});

it.each([
  { field: 'question', value: `sk-${'A'.repeat(24)}` },
  { field: 'selected message', value: 'C:\\Users\\synthetic\\private.txt' },
  { field: 'older context', value: `ghp_${'B'.repeat(24)}` },
])('blocks sensitive $field before invoking the manager without echoing the value', async ({ field, value }) => {
  const f = fixture();
  const execute = vi.fn(async () => { throw new Error('must not run'); });
  try {
    if (field === 'selected message' || field === 'older context') {
      f.store.db.prepare('UPDATE team_project_messages SET body = ? WHERE id = ?')
        .run(value, field === 'selected message' ? f.second.id : f.first.id);
    }
    const request = requestTeamManagerReply(f.store, { credential: f.owner.credential,
      projectId: f.project.id, sourceMessageId: f.second.id,
      question: field === 'question' ? value : 'What next?', mutationId: randomUUID() }, execute);
    const error = await request.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('Modellübergabe gesperrt');
    expect((error as Error).message).not.toContain(value);
    expect(execute).not.toHaveBeenCalled();
    expect(listTeamManagerReplies(f.store, { credential: f.owner.credential,
      projectId: f.project.id, topicCardId: null })).toEqual([]);
  } finally { f.dispose(); }
});

it.each([`sk-${'C'.repeat(24)}`, 'C:\\Users\\synthetic\\private.txt'])(
  'refuses a manager reply containing sensitive output without saving or echoing it', async (value) => {
    const f = fixture();
    try {
      const request = requestTeamManagerReply(f.store, { credential: f.owner.credential,
        projectId: f.project.id, sourceMessageId: f.second.id,
        question: 'What next?', mutationId: randomUUID() }, async (invocation) => {
        writeFileSync(invocation.outputPath, JSON.stringify({ answer: `Read ${value}`,
          citedMessageIds: [f.second.id] }));
      });
      const error = await request.catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain('Modellübergabe gesperrt');
      expect((error as Error).message).not.toContain(value);
      expect(listTeamManagerReplies(f.store, { credential: f.member.credential,
        projectId: f.project.id, topicCardId: null })).toEqual([]);
    } finally { f.dispose(); }
  });

it('rejects members, reused mutation IDs, and citations outside supplied same-topic human messages', async () => {
  const f = fixture();
  try {
    const input = { credential: f.owner.credential, projectId: f.project.id,
      sourceMessageId: f.second.id, question: 'What next?', mutationId: randomUUID() };
    await expect(requestTeamManagerReply(f.store, { ...input, credential: f.member.credential },
      async () => { throw new Error('must not run'); })).rejects.toThrow('Only the team owner');
    await expect(requestTeamManagerReply(f.store, input, async (invocation) => {
      writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'Unsupported.',
        citedMessageIds: [randomUUID()] }));
    })).rejects.toThrow('outside its supplied context');
    expect(listTeamManagerReplies(f.store, { credential: f.owner.credential,
      projectId: f.project.id, topicCardId: null })).toEqual([]);
    const successful = await requestTeamManagerReply(f.store, input, async (invocation) => {
      writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'Clarify the scope.',
        citedMessageIds: [f.second.id] }));
    });
    expect(successful.repeated).toBe(false);
    await expect(requestTeamManagerReply(f.store, { ...input, question: 'Different question' },
      async () => { throw new Error('must not run'); })).rejects.toThrow('mutation already used');
  } finally { f.dispose(); }
});

it('lets a member ask only after owner opt-in and rejects a reply if the grant changes during execution', async () => {
  const f = fixture();
  const request = { credential: f.member.credential, projectId: f.project.id,
    sourceMessageId: f.first.id, question: 'What should we clarify?', mutationId: randomUUID() };
  const execute = vi.fn(async (invocation: { outputPath: string; stdin?: string }) => {
    expect(invocation.stdin).toContain('Team question:');
    writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'Clarify the review owner.',
      citedMessageIds: [f.first.id] }));
  });
  try {
    await expect(requestTeamManagerReply(f.store, request, execute)).rejects.toThrow('Only the team owner');
    expect(execute).not.toHaveBeenCalled();
    saveTeamManagerSettings(f.store, { credential: f.owner.credential, expectedRevision: 1,
      agentId: f.agent.id, model: null, effort: 'medium', initiative: 'attentive',
      memberQuestionsEnabled: true });
    const saved = await requestTeamManagerReply(f.store, request, execute);
    expect(saved.reply.sourceMessageId).toBe(f.first.id);
    expect(listTeamManagerReplies(f.store, { credential: f.owner.credential,
      projectId: f.project.id, topicCardId: null })).toContainEqual(saved.reply);
    expect(execute).toHaveBeenCalledTimes(1);
    await expect(requestTeamManagerReply(f.store, { ...request, mutationId: randomUUID() },
      async (invocation) => {
        saveTeamManagerSettings(f.store, { credential: f.owner.credential, expectedRevision: 2,
          agentId: f.agent.id, model: null, effort: 'medium', initiative: 'attentive',
          memberQuestionsEnabled: false });
        writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'This must not be stored.',
          citedMessageIds: [f.first.id] }));
      })).rejects.toThrow('access or settings changed');
    expect(listTeamManagerReplies(f.store, { credential: f.owner.credential,
      projectId: f.project.id, topicCardId: null })).toEqual([saved.reply]);
    await expect(requestTeamManagerReply(f.store, { ...request, mutationId: randomUUID() }, execute))
      .rejects.toThrow('Only the team owner');
  } finally { f.dispose(); }
});

it('requires current planning rights for a member before and after the CLI call', async () => {
  const f = fixture();
  const execute = vi.fn(async (invocation: { outputPath: string }) => {
    setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'read');
    writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'Clarify the scope.',
      citedMessageIds: [f.first.id] }));
  });
  try {
    saveTeamManagerSettings(f.store, { credential: f.owner.credential, expectedRevision: 1,
      agentId: f.agent.id, model: null, effort: 'medium', initiative: 'attentive',
      memberQuestionsEnabled: true });
    const request = { credential: f.member.credential, projectId: f.project.id,
      sourceMessageId: f.first.id, question: 'What next?', mutationId: randomUUID() };
    const viewer = acceptTeamMemberInvite(f.store.db,
      createTeamMemberInvite(f.store.db, f.owner.credential, f.owner.workspaceId, 'viewer').secret,
      'Viewer');
    await expect(requestTeamManagerReply(f.store, { ...request, credential: viewer.credential }, execute))
      .rejects.toThrow('not permitted');
    setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'read');
    await expect(requestTeamManagerReply(f.store, request, execute)).rejects.toThrow('not permitted');
    expect(execute).not.toHaveBeenCalled();
    setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'edit');
    await expect(requestTeamManagerReply(f.store, request, execute)).rejects.toThrow('not permitted');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(listTeamManagerReplies(f.store, { credential: f.owner.credential,
      projectId: f.project.id, topicCardId: null })).toEqual([]);
  } finally { f.dispose(); }
});

it('limits each non-owner to 20 started manager replies in a rolling day without blocking saved retries', async () => {
  const f = fixture();
  const execute = vi.fn(async (invocation: { outputPath: string }) => {
    writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'Review the next step.',
      citedMessageIds: [f.first.id] }));
  });
  try {
    saveTeamManagerSettings(f.store, { credential: f.owner.credential, expectedRevision: 1,
      agentId: f.agent.id, model: null, effort: 'medium', initiative: 'attentive',
      memberQuestionsEnabled: true });
    const base = { credential: f.member.credential, projectId: f.project.id,
      sourceMessageId: f.first.id, question: 'What next?' };
    const firstMutation = randomUUID();
    const first = await requestTeamManagerReply(f.store, { ...base, mutationId: firstMutation }, execute);
    for (let index = 1; index < 20; index++)
      await requestTeamManagerReply(f.store, { ...base, mutationId: randomUUID() }, execute);
    expect(execute).toHaveBeenCalledTimes(20);
    await expect(requestTeamManagerReply(f.store, { ...base, mutationId: randomUUID() }, execute))
      .rejects.toThrow('Daily team manager reply limit');
    expect(execute).toHaveBeenCalledTimes(20);
    expect(await requestTeamManagerReply(f.store, { ...base, mutationId: firstMutation }, execute))
      .toMatchObject({ repeated: true, reply: first.reply });
    expect(execute).toHaveBeenCalledTimes(20);
    const owner = await requestTeamManagerReply(f.store, { ...base, credential: f.owner.credential,
      mutationId: randomUUID() }, execute);
    expect(owner.repeated).toBe(false);
    f.store.db.prepare('UPDATE team_manager_replies SET created_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 25 * 60 * 60 * 1_000).toISOString(), first.reply.id);
    f.store.db.prepare('UPDATE team_manager_reply_attempts SET started_at = ? WHERE mutation_id = ?')
      .run(new Date(Date.now() - 25 * 60 * 60 * 1_000).toISOString(), firstMutation);
    const renewed = await requestTeamManagerReply(f.store, { ...base, mutationId: randomUUID() }, execute);
    expect(renewed.repeated).toBe(false);
  } finally { f.dispose(); }
});

it('counts failed member handoffs across restart, binds mutation IDs, and checks current rights first', async () => {
  const f = fixture();
  let reopened: StudioStore | undefined;
  const execute = vi.fn(async () => { throw new Error('Synthetic CLI failure'); });
  try {
    saveTeamManagerSettings(f.store, { credential: f.owner.credential, expectedRevision: 1,
      agentId: f.agent.id, model: null, effort: 'medium', initiative: 'attentive',
      memberQuestionsEnabled: true });
    const base = { credential: f.member.credential, projectId: f.project.id,
      sourceMessageId: f.first.id, question: 'What next?' };
    const mutationId = randomUUID();
    await expect(requestTeamManagerReply(f.store, { ...base, mutationId }, execute))
      .rejects.toThrow('Synthetic CLI failure');
    await expect(requestTeamManagerReply(f.store, { ...base, mutationId }, execute))
      .rejects.toThrow('already started');
    await expect(requestTeamManagerReply(f.store, { ...base, mutationId, question: 'Another question?' }, execute))
      .rejects.toThrow('mutation already used');
    expect(execute).toHaveBeenCalledTimes(1);
    for (let index = 1; index < 20; index++)
      await expect(requestTeamManagerReply(f.store, { ...base, mutationId: randomUUID() }, execute))
        .rejects.toThrow('Synthetic CLI failure');
    expect(execute).toHaveBeenCalledTimes(20);
    reopened = new StudioStore(join(f.root, 'studio.sqlite'));
    installTeamManagerReplies(reopened.db);
    await expect(requestTeamManagerReply(reopened, { ...base, mutationId: randomUUID() }, execute))
      .rejects.toThrow('Daily team manager request limit');
    expect(execute).toHaveBeenCalledTimes(20);
    setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'read');
    await expect(requestTeamManagerReply(reopened, { ...base, mutationId: randomUUID() }, execute))
      .rejects.toThrow('not permitted');
    expect(execute).toHaveBeenCalledTimes(20);
    await expect(requestTeamManagerReply(reopened, { ...base, credential: f.owner.credential,
      mutationId: randomUUID() }, execute)).rejects.toThrow('Synthetic CLI failure');
    expect(execute).toHaveBeenCalledTimes(21);
  } finally { reopened?.close(); f.dispose(); }
});

it('counts saved member replies from before attempt reservations toward the handoff limit', async () => {
  const f = fixture();
  const execute = vi.fn(async () => { throw new Error('Synthetic CLI failure'); });
  try {
    saveTeamManagerSettings(f.store, { credential: f.owner.credential, expectedRevision: 1,
      agentId: f.agent.id, model: null, effort: 'medium', initiative: 'attentive',
      memberQuestionsEnabled: true });
    const insert = f.store.db.prepare(`INSERT INTO team_manager_replies
      (id, workspace_id, project_id, mutation_id, requested_by, source_message_id,
      source_created_at, topic_card_id, question, body, cited_message_ids, agent_id,
      agent_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`);
    for (let index = 0; index < 19; index++) insert.run(randomUUID(), f.owner.workspaceId,
      f.project.id, randomUUID(), f.member.member.id, f.first.id, f.first.createdAt,
      'Earlier question', 'Earlier answer', JSON.stringify([f.first.id]),
      f.agent.id, f.agent.name, new Date().toISOString());
    const base = { credential: f.member.credential, projectId: f.project.id,
      sourceMessageId: f.first.id, question: 'What next?' };
    await expect(requestTeamManagerReply(f.store, { ...base, mutationId: randomUUID() }, execute))
      .rejects.toThrow('Synthetic CLI failure');
    await expect(requestTeamManagerReply(f.store, { ...base, mutationId: randomUUID() }, execute))
      .rejects.toThrow('Daily team manager request limit');
    expect(execute).toHaveBeenCalledTimes(1);
  } finally { f.dispose(); }
});

it('keeps answering in a project that already has hundreds of saved replies', async () => {
  const f = fixture();
  try {
    saveTeamManagerSettings(f.store, { credential: f.owner.credential, expectedRevision: 1,
      agentId: f.agent.id, model: null, effort: 'medium', initiative: 'attentive',
      memberQuestionsEnabled: true });
    const insert = f.store.db.prepare(`INSERT INTO team_manager_replies
      (id, workspace_id, project_id, mutation_id, requested_by, source_message_id,
      source_created_at, topic_card_id, question, body, cited_message_ids, agent_id,
      agent_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`);
    const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60 * 1_000).toISOString();
    f.store.db.transaction(() => {
      for (let index = 0; index < 600; index++) insert.run(randomUUID(), f.owner.workspaceId,
        f.project.id, randomUUID(), f.member.member.id, f.first.id, f.first.createdAt,
        'Synthetic question', 'Synthetic answer', JSON.stringify([f.first.id]),
        f.agent.id, f.agent.name, lastWeek);
    })();
    const execute = async (invocation: { outputPath: string }) => {
      writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'Start with the navigation.',
        citedMessageIds: [f.first.id] }));
    };
    for (const credential of [f.member.credential, f.owner.credential]) {
      const { reply } = await requestTeamManagerReply(f.store, { credential, projectId: f.project.id,
        sourceMessageId: f.first.id, mutationId: randomUUID(), question: 'What next?' }, execute);
      expect(reply.body).toBe('Start with the navigation.');
      expect(listTeamManagerReplies(f.store, { credential, projectId: f.project.id,
        topicCardId: null }).at(-1)!.id).toBe(reply.id);
    }
  } finally { f.dispose(); }
});

it('rechecks the member reply limit after the CLI finishes', async () => {
  const f = fixture();
  try {
    saveTeamManagerSettings(f.store, { credential: f.owner.credential, expectedRevision: 1,
      agentId: f.agent.id, model: null, effort: 'medium', initiative: 'attentive',
      memberQuestionsEnabled: true });
    const request = { credential: f.member.credential, projectId: f.project.id,
      sourceMessageId: f.first.id, question: 'What next?', mutationId: randomUUID() };
    await expect(requestTeamManagerReply(f.store, request, async (invocation) => {
      const insert = f.store.db.prepare(`INSERT INTO team_manager_replies
        (id, workspace_id, project_id, mutation_id, requested_by, source_message_id,
        source_created_at, topic_card_id, question, body, cited_message_ids, agent_id,
        agent_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`);
      for (let index = 0; index < 20; index++) insert.run(randomUUID(), f.owner.workspaceId,
        f.project.id, randomUUID(), f.member.member.id, f.first.id, f.first.createdAt,
        'Synthetic question', 'Synthetic answer', JSON.stringify([f.first.id]),
        f.agent.id, f.agent.name, new Date().toISOString());
      writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'Too late to save.',
        citedMessageIds: [f.first.id] }));
    })).rejects.toThrow('Daily team manager reply limit');
    expect(listTeamManagerReplies(f.store, { credential: f.owner.credential,
      projectId: f.project.id, topicCardId: null })).toHaveLength(20);
  } finally { f.dispose(); }
});

it('rechecks access and settings after model execution; revocation hides stored replies', async () => {
  const f = fixture();
  try {
    const input = { credential: f.owner.credential, projectId: f.project.id,
      sourceMessageId: f.second.id, question: 'What next?', mutationId: randomUUID() };
    await expect(requestTeamManagerReply(f.store, input, async (invocation) => {
      saveTeamManagerSettings(f.store, { credential: f.owner.credential, expectedRevision: 1,
        agentId: null, model: null, effort: null, initiative: 'quiet' });
      writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'Untrusted.',
        citedMessageIds: [f.second.id] }));
    })).rejects.toThrow('access or settings changed');
    expect(listTeamManagerReplies(f.store, { credential: f.owner.credential,
      projectId: f.project.id, topicCardId: null })).toEqual([]);
    saveTeamManagerSettings(f.store, { credential: f.owner.credential, expectedRevision: 2,
      agentId: f.agent.id, model: null, effort: 'medium', initiative: 'attentive' });
    await requestTeamManagerReply(f.store, { ...input, mutationId: randomUUID() }, async (invocation) => {
      writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'Clarify the next step.',
        citedMessageIds: [f.second.id] }));
    });
    setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'none');
    expect(() => listTeamManagerReplies(f.store, { credential: f.member.credential,
      projectId: f.project.id, topicCardId: null })).toThrow('not permitted');
  } finally { f.dispose(); }
});

it('rejects a reply when its selected agent is deleted during model execution', async () => {
  const f = fixture();
  try {
    await expect(requestTeamManagerReply(f.store, { credential: f.owner.credential,
      projectId: f.project.id, sourceMessageId: f.second.id,
      question: 'What next?', mutationId: randomUUID() }, async (invocation) => {
      f.store.db.prepare('DELETE FROM agents WHERE id = ?').run(f.agent.id);
      writeFileSync(invocation.outputPath, JSON.stringify({
        answer: 'A stale answer.', citedMessageIds: [f.second.id],
      }));
    })).rejects.toThrow('Request a fresh reply');
    expect(listTeamManagerReplies(f.store, { credential: f.owner.credential,
      projectId: f.project.id, topicCardId: null })).toEqual([]);
  } finally { f.dispose(); }
});

it('omits saved AI draft messages and refuses stale cited human context', async () => {
  const f = fixture();
  try {
    const generated = postTeamProjectMessage(f.store, { credential: f.owner.credential,
      projectId: f.project.id, mutationId: randomUUID(),
      body: `${TEAM_WHITEBOARD_AI_MESSAGE_PREFIX}This is a saved AI draft.` }).message;
    const selected = postTeamProjectMessage(f.store, { credential: f.owner.credential,
      projectId: f.project.id, mutationId: randomUUID(), body: 'Please help scope this decision.' }).message;
    const base = { credential: f.owner.credential, projectId: f.project.id,
      sourceMessageId: selected.id, question: 'What should we discuss?', mutationId: randomUUID() };
    await expect(requestTeamManagerReply(f.store, { ...base, sourceMessageId: generated.id },
      async () => { throw new Error('must not run'); })).rejects.toThrow('human team message');
    await expect(requestTeamManagerReply(f.store, base, async (invocation) => {
      expect(invocation.stdin).not.toContain(generated.id);
      expect(invocation.stdin).not.toContain('saved AI draft');
      f.store.db.prepare('UPDATE team_project_messages SET body = ? WHERE id = ?')
        .run('Edited after model context was collected.', f.first.id);
      writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'Clarify the scope.',
        citedMessageIds: [f.first.id, selected.id] }));
    })).rejects.toThrow('Team context changed');
    expect(listTeamManagerReplies(f.store, { credential: f.owner.credential,
      projectId: f.project.id, topicCardId: null })).toEqual([]);
  } finally { f.dispose(); }
});

it('coalesces a same-ID retry and blocks a second paid request while one is running', async () => {
  const f = fixture();
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => { release = resolve; });
  const execute = vi.fn(async (invocation: { outputPath: string }) => {
    await barrier;
    writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'Discuss the navigation first.',
      citedMessageIds: [f.second.id] }));
  });
  try {
    const input = { credential: f.owner.credential, projectId: f.project.id,
      sourceMessageId: f.second.id, question: 'What next?', mutationId: randomUUID() };
    const first = requestTeamManagerReply(f.store, input, execute);
    const retry = requestTeamManagerReply(f.store, input, execute);
    await expect(requestTeamManagerReply(f.store, { ...input, mutationId: randomUUID() }, execute))
      .rejects.toThrow('already running');
    release();
    const [a, b] = await Promise.all([first, retry]);
    expect(a.reply.id).toBe(b.reply.id);
    expect(execute).toHaveBeenCalledTimes(1);
  } finally { release(); f.dispose(); }
});

it('keeps card-topic context and replies out of the general team thread', async () => {
  const f = fixture();
  try {
    const columnId = f.store.snapshot(f.project.id).columns[0]!.id;
    const card = f.store.createCard({ projectId: f.project.id, columnId,
      title: 'Synthetic card', description: 'Synthetic only.' });
    const scoped = postTeamProjectMessage(f.store, { credential: f.owner.credential,
      projectId: f.project.id, mutationId: randomUUID(), body: 'Review the card navigation.',
      topicCardId: card.id }).message;
    const input = { credential: f.owner.credential, projectId: f.project.id,
      sourceMessageId: scoped.id, question: 'What next for this card?', mutationId: randomUUID() };
    const result = await requestTeamManagerReply(f.store, input, async (invocation) => {
      expect(invocation.stdin).toContain(scoped.id);
      expect(invocation.stdin).not.toContain(f.first.id);
      expect(invocation.stdin).not.toContain(f.second.id);
      writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'Clarify the navigation goal.',
        citedMessageIds: [scoped.id] }));
    });
    expect(result.reply.topicCardId).toBe(card.id);
    expect(listTeamManagerReplies(f.store, { credential: f.member.credential,
      projectId: f.project.id, topicCardId: null })).toEqual([]);
    expect(listTeamManagerReplies(f.store, { credential: f.member.credential,
      projectId: f.project.id, topicCardId: card.id })).toEqual([result.reply]);
  } finally { f.dispose(); }
});

it('keeps a failed CLI attempt out of the shared transcript', async () => {
  const f = fixture();
  try {
    await expect(requestTeamManagerReply(f.store, { credential: f.owner.credential,
      projectId: f.project.id, sourceMessageId: f.second.id,
      question: 'What next?', mutationId: randomUUID() }, async () => {
      throw new Error('Synthetic CLI unavailable');
    })).rejects.toThrow('Synthetic CLI unavailable');
    expect(listTeamManagerReplies(f.store, { credential: f.member.credential,
      projectId: f.project.id, topicCardId: null })).toEqual([]);
  } finally { f.dispose(); }
});

it('serves a persisted reply through the authenticated coordinator to a second member client', async () => {
  const f = fixture(), prompts: string[] = [];
  const coordinator = new TeamCoordinatorHttp(f.store, undefined, Date.now, undefined,
    async (invocation) => {
      prompts.push(invocation.stdin!);
      writeFileSync(invocation.outputPath, JSON.stringify({ answer: 'First agree on the card scope.',
        citedMessageIds: [f.second.id] }));
    });
  try {
    const base = await coordinator.start();
    const memberDenied = await fetch(`${base}/v1/projects/${f.project.id}/discussion/manager-replies`, {
      method: 'POST', headers: { Authorization: `Bearer ${f.member.credential}`,
        'Content-Type': 'application/json' }, body: JSON.stringify({ sourceMessageId: f.second.id,
          question: 'What next?', mutationId: randomUUID() }) });
    expect(memberDenied.status).toBe(403);
    const ownerConnections = new TeamConnectionStore(f.root, secure);
    await ownerConnections.save({ workspaceId: f.owner.workspaceId, memberId: f.owner.owner.id,
      displayName: f.owner.owner.displayName, role: 'owner', credential: f.owner.credential,
      coordinatorUrl: base });
    const memberRoot = mkdtempSync(join(tmpdir(), 'branchloom-manager-reader-'));
    try {
      const memberConnections = new TeamConnectionStore(memberRoot, secure);
      await memberConnections.save({ workspaceId: f.owner.workspaceId, memberId: f.member.member.id,
        displayName: f.member.member.displayName, role: 'developer', credential: f.member.credential,
        coordinatorUrl: base });
      const ownerClient = new TeamRemoteClient(ownerConnections, new TeamJoinAttemptStore(f.root, secure));
      const memberClient = new TeamRemoteClient(memberConnections, new TeamJoinAttemptStore(memberRoot, secure));
      const mutationId = randomUUID();
      const result = await ownerClient.requestTeamManagerReply({ workspaceId: f.owner.workspaceId, expectedMemberId: f.owner.owner.id,
        projectId: f.project.id, sourceMessageId: f.second.id, question: 'What next?', mutationId, language: 'ru' });
      expect(result.reply.body).toBe('First agree on the card scope.');
      expect(prompts).toEqual([expect.stringContaining('otherwise Russian.')]);
      expect(await memberClient.listTeamManagerReplies({ workspaceId: f.owner.workspaceId, expectedMemberId: f.member.member.id,
        projectId: f.project.id, topicCardId: null })).toEqual([result.reply]);
      for (let index = 0; index < 101; index++) postTeamProjectMessage(f.store, {
        credential: f.owner.credential, projectId: f.project.id, mutationId: randomUUID(),
        body: `Later synthetic team message ${index}` });
      expect(listTeamProjectMessages(f.store, { credential: f.member.credential,
        projectId: f.project.id, topicCardId: null }).some((message) => message.id === f.second.id)).toBe(false);
      const sourceInput = { workspaceId: f.owner.workspaceId, expectedMemberId: f.member.member.id, projectId: f.project.id,
        replyId: result.reply.id, messageId: f.second.id, topicCardId: null };
      const source = await memberClient.teamManagerReplySource(sourceInput);
      expect(source).toMatchObject({ replyId: result.reply.id,
        message: { id: f.second.id, body: f.second.body, authorName: f.second.authorName,
          topicCardId: null } });
      expect(() => teamManagerReplySource(f.store, { credential: f.member.credential,
        projectId: f.project.id, replyId: result.reply.id, messageId: f.first.id,
        topicCardId: null })).toThrow('unavailable');
      await expect(memberClient.teamManagerReplySource({ ...sourceInput, topicCardId: randomUUID() }))
        .rejects.toThrow();
      expect(() => checkedTeamManagerReplySource({ replyId: result.reply.id,
        message: { ...f.second, id: f.first.id } }, sourceInput)).toThrow('unrelated');
      expect(() => checkedTeamManagerReplySource({ replyId: result.reply.id,
        message: { ...f.second, body: `${TEAM_WHITEBOARD_AI_MESSAGE_PREFIX} synthetic` } }, sourceInput))
        .toThrow('unrelated');
      vi.spyOn(memberClient as unknown as { authenticated: (...args: unknown[]) => Promise<unknown> },
        'authenticated').mockResolvedValueOnce({ replies: [{ ...result.reply, topicCardId: randomUUID() }] });
      await expect(memberClient.listTeamManagerReplies({ workspaceId: f.owner.workspaceId, expectedMemberId: f.member.member.id,
        projectId: f.project.id, topicCardId: null }))
        .rejects.toThrow('Coordinator returned a manager reply for another topic.');
      expect(await ownerClient.requestTeamManagerReply({ workspaceId: f.owner.workspaceId, expectedMemberId: f.owner.owner.id,
        projectId: f.project.id, sourceMessageId: f.second.id, question: 'What next?', mutationId }))
        .toMatchObject({ repeated: true, reply: result.reply });
      setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'none');
      await expect(memberClient.teamManagerReplySource(sourceInput)).rejects.toThrow();
    } finally { rmSync(memberRoot, { recursive: true, force: true }); }
  } finally { await coordinator.close(); f.dispose(); }
});
