import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { SessionRunner } from '../../src/main/cli';
import { discussTaskDraft } from '../../src/main/task-draft';
import { discussIdea } from '../../src/main/ideas';
import { proposeWorkflow } from '../../src/main/workflow-planner';
import { proposeCardWireframe } from '../../src/main/wireframe-proposal';
import { containsKnownCredential } from '../../src/main/team-member-content-scan';
import { assertSafeModelContext, scanModelContext, sharedTeamTitle, redactSensitiveText } from '../../src/main/sensitive-content';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-sensitive-test-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'store.sqlite'));
  const project = store.createProject({ name: 'Synthetic', path: root });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Ordinary task' });
  const agent = store.saveAgent({ name: 'Codex fixture', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
  return { root, store, project, card, agent };
}

describe('model handoff guard', () => {
  it.each(['BLS1.', 'BLC1.', 'BL1.' + 'x'.repeat(48) + '.'])('hides %s codes in titles, handoffs and Git changes', prefix => {
    const code = prefix + 'a'.repeat(42) + '-';
    const text = 'Karte ' + code;
    expect(containsKnownCredential(text)).toBe(true);
    expect(redactSensitiveText(text)).toEqual({ text: 'Karte [ausgeblendet: Branchloom-Zugangscode]', redacted: true });
    expect(sharedTeamTitle('a'.repeat(151) + text)).toEqual('[Sensitive title hidden]');
    expect(() => assertSafeModelContext([{ field: 'Karte', text }])).toThrow('Branchloom-Zugangscode');
  });

  it('names field, line and category without returning detected values', () => {
    const token = 'sk-' + 'q'.repeat(24);
    const fields = [{ field: 'Beschreibung', text: `First line\nuse ${token}` }];
    expect(scanModelContext(fields)).toEqual([{ field: 'Beschreibung', line: 2, category: 'API-Schlüssel' }]);
    try { assertSafeModelContext(fields); throw new Error('Expected rejection'); }
    catch (error) {
      const message = String(error);
      expect(message).toContain('Beschreibung, Zeile 2 (API-Schlüssel)');
      expect(message).not.toContain(token);
    }
  });

  it('allows normal code, package names and relative paths', () => {
    expect(scanModelContext([{ field: 'code', text: 'Use process.env.OPENAI_API_KEY in src/config.ts.\nDocument .env.example with a placeholder.\nWork in packages/ui.' }])).toEqual([]);
  });

  /** Put together here, so that no check of this repository takes an example for the folder of a real person. */
  const real = (text: string) => text.replaceAll('HOME', 'home').replaceAll('USERS', 'Users');
  const held = (text: string) => scanModelContext([{ field: 'Text', text: real(text) }]).length > 0;

  it('leaves a folder of the project alone that is called like the one above all user folders', async () => {
    const inside = ['src/views/HOME/components/Banner.vue', 'Ändere src/views/HOME/components/Banner.vue.', 'Zeile\nsrc/views/HOME/components/Banner.vue:4:2', '(templates/HOME/partials/nav.html)', '/* src/views/HOME/parts/nav.ts */', '// src/views/HOME/parts/nav.ts',
      '`src/components/HOME/hero/index.tsx`', '**src/pages/HOME/parts/nav.ts**', "import Banner from '@/views/HOME/components/Banner.vue'", '+++ b/src/pages/HOME/parts/nav.ts', '+src/pages/HOME/parts/nav.ts', '{"path":"resources/views/HOME/partials/nav.blade.php"}',
      'Features/USERS/Commands/Create.cs', 'Seiten/Übersicht/HOME/teile/Kopf.tsx', 'HOME/templates/HOME/partials/nav.html', 'app/(tabs)/HOME/details/[id].tsx', 'src/app/[lang]/HOME/parts/Hero.tsx', 'src/pdf-export/HOME/parts/nav.ts', './src/views/HOME/parts/nav.ts', "import Hero from '~/components/HOME/hero/Hero.vue'", "import Hero from '$lib/HOME/hero/Hero.svelte'",
      "  { path: '/start', component: () => import('@/views/HOME/parts/Start.vue') },", '| /start | src/views/HOME/parts/Start.vue |', 'Die Seite /start fehlt. Siehe src/views/HOME/parts/Start.vue',
      'Siehe https://example.com/entwurf und baue src/views/HOME/components/Banner.vue um.', '/Volumes/SSD ist voll.\nÄndere src/views/HOME/components/Banner.vue.', 'Ein langer Text. '.repeat(40) + 'src/views/HOME/components/Banner.vue',
      ...[...'"\'`([{<>,;=|*„“‚‘«»'].flatMap(sign => [`${sign}src/views/HOME/parts/nav.ts`, `/start${sign} src/views/HOME/parts/nav.ts`]), '/start: src/views/HOME/parts/nav.ts'];
    expect(inside.filter(held)).toEqual([]);
    expect(inside.filter(text => held(JSON.stringify({ body: `Ändern:\n${text}` })))).toEqual([]);
    expect(redactSensitiveText(real('src/views/HOME/parts/Banner.vue, src/HOME/bin:/HOME/max/x und /HOME/max/shop/x'))).toEqual({ text: real('src/views/HOME/parts/Banner.vue, src/HOME/bin:[ausgeblendet: privater Benutzerpfad]x und [ausgeblendet: privater Benutzerpfad]shop/x'), redacted: true });
    const { store, project } = fixture();
    let calls = 0;
    try {
      await proposeWorkflow(store, { projectId: project.id, request: real('Baue src/views/HOME/components/Banner.vue um.') }, async () => { calls++; }).catch(() => undefined);
      expect(calls).toBe(1);
    } finally { store.close(); }
  });

  it('still finds the folder of a person, however the path begins', () => {
    const outside = ['/HOME/max/shop/x', '(/HOME/max/x)', '"/HOME/max/x"', '**/HOME/max/x**', 'Zeile\n/HOME/max/x', 'PATH=/HOME/max/bin', '+/HOME/max/x', '-I/HOME/max/include', '$ROOT/HOME/max/x', '~/HOME/max/x', './HOME/max/x', '../HOME/max/x',
      'C:/USERS/max/x', 'DateiC:\\USERS\\max\\x', 'C:\\USERS\\max\\x', '/c/USERS/max/x', 'c/USERS/max/x', '/mnt/c/USERS/max/x', 'mnt/c/USERS/max/x', '/Volumes/SSD/USERS/max/x', 'Volumes/SSD/USERS/max/x', '/Volumes/Macintosh HD/USERS/max/x', '/Volumes/Meine große Platte/USERS/max/x', 'C:/Meine Dateien/USERS/max/x', '/var/HOME/max/x', 'var/HOME/max/x', '„var/HOME/max/x“', 'usr/HOME/max/x', 'export/HOME/max/x', 'C:\\temp\\rootfs/HOME/max/x', '/data/Old\\ Disk/HOME/max/x', 'Siehe https://example.com/entwurf\n/data/Old Disk/HOME/max/x', 'mnt/data/HOME/max/x', 'Macintosh HD/USERS/max/x', "option '-L/Volumes/Big Disk/USERS/max/x'", '/Volumes/Max’s Disk/USERS/max/x', '/data/Old Disk/HOME/max/x', '/data/Ubuntu 22.04 alt/HOME/max/x', '\\\\nas\\Alte Daten/HOME/max/x', '$DISK/My Files/HOME/max/x', '~/USERS/max/x', '[Bild](/HOME/max/x/y.png)',
      'file:///HOME/max/x', '//nas/HOME/max/x', 'max@host:/HOME/max/x', 'https://example.com/HOME/max/x', 'a/HOME/max/x', '/HOME/max/src/views/HOME/parts/Banner.vue', 'src/HOME/x//HOME/max/y', 'src/HOME/bin:/HOME/max/bin', '/ordner'.repeat(80) + '/HOME/max/x'];
    expect(outside.filter(text => !held(text))).toEqual([]);
    expect(outside.filter(text => !text.includes('\\') && !held(JSON.stringify({ body: `Ändern:\n${text}` })))).toEqual([]);
  });

  it('recognizes a concrete home path and named key assignment without echoing them', () => {
    const key = 'OPENROUTER_API_KEY=' + 'k'.repeat(20);
    const home = ['C:', 'Users', 'example', 'Documents'].join('\\');
    const findings = scanModelContext([{ field: 'Kontext', text: `${key}\n${home}` }]);
    expect(findings).toEqual([
      { field: 'Kontext', line: 1, category: 'API-Schlüssel-Zuweisung' },
      { field: 'Kontext', line: 2, category: 'privater Benutzerpfad' },
    ]);
    expect(() => assertSafeModelContext([{ field: 'Kontext', text: `${key}\n${home}` }])).toThrow('Modellübergabe gesperrt');
  });

  it('blocks a card CLI start before creating a session or worktree', () => {
    const { store, card, agent } = fixture();
    const token = 'ghp_' + 'a'.repeat(25);
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    try {
      expect(() => runner.start({ cardId: card.id, agentId: agent.id, prompt: `Start\n${token}`, useWorktree: true })).toThrow('Agentenauftrag, Zeile 2');
      expect(store.snapshot(card.projectId).sessions).toHaveLength(0);
      expect(store.cardWorktree(card.id)).toBeNull();
    } finally { runner.dispose(); store.close(); }
  });

  it('rejects read-only discussions and planning before calling the executor', async () => {
    const { root, store, project, card } = fixture();
    const token = 'sk-' + 'r'.repeat(24);
    let calls = 0;
    const execute = async () => { calls++; };
    try {
      await expect(discussTaskDraft(store, { projectId: project.id, turns: [{ role: 'user', text: `Discuss\n${token}` }] }, execute)).rejects.toThrow('Gesprächsbeitrag 1 (user), Zeile 2');
      await expect(discussIdea(store, { projectId: project.id, title: 'Idea', body: `Notes\n${token}`, category: 'idea', turns: [{ role: 'user', text: 'Discuss' }] }, execute)).rejects.toThrow('Ideennotizen, Zeile 2');
      await expect(proposeWorkflow(store, { projectId: project.id, request: `Plan\n${token}` }, execute)).rejects.toThrow('Planungswunsch, Zeile 2');
      writeFileSync(join(root, 'README.md'), `Project notes\n${token}`);
      await expect(proposeCardWireframe(store, { projectId: project.id, cardId: card.id }, execute)).rejects.toThrow('Projekt-README');
      expect(calls).toBe(0);
    } finally { store.close(); }
  });

  it('blocks a sensitive board title before sending the idea-placement context to Codex', async () => {
    const { store, project, card } = fixture();
    const token = 'ghp_' + 's'.repeat(25);
    store.updateCard({ id: card.id, title: `Review ${token}` });
    let calls = 0;
    try {
      await expect(discussIdea(store, { projectId: project.id, title: 'New idea', body: '', category: 'idea',
        turns: [{ role: 'user', text: 'Where does this fit?' }] }, async () => { calls++; }))
        .rejects.toThrow('Kartentitel 1');
      expect(calls).toBe(0);
      expect(store.snapshot(project.id).sessions).toHaveLength(0);
    } finally { store.close(); }
  });
});
