import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanMemoryVault } from '../../src/main/memory-vault-import';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'jarvis-vault-import-test-'));
  roots.push(root);
  const vault = join(root, 'vault');
  const projectFolder = join(root, 'project');
  mkdirSync(vault); mkdirSync(projectFolder);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic', path: projectFolder });
  return { root, vault, store, project };
}

describe('explicit Markdown vault import', () => {
  it('previews nested files, detects duplicate titles and preserves Wiki links on transactional import', () => {
    const { vault, store, project } = fixture();
    store.saveNote({ projectId: project.id, title: 'Bestehend', body: 'leave intact', tags: [], links: [] });
    mkdirSync(join(vault, 'nested'));
    writeFileSync(join(vault, 'A.md'), '# A\n\nSiehe [[B]] und [[Bestehend]].\n');
    writeFileSync(join(vault, 'nested', 'B.md'), '---\ntags: ["wissen"]\n---\n# B\n\nAntwort.\n');
    writeFileSync(join(vault, 'Bestehend.md'), '# Bestehend\n\noverwrite attempt');
    const preview = scanMemoryVault(vault, ['Bestehend']);
    expect(preview.files).toHaveLength(3);
    expect(preview.files.find((file) => file.key === 'Bestehend.md')).toMatchObject({ eligible: false });
    expect(preview.files.find((file) => file.key === 'nested/B.md')).toMatchObject({ title: 'B', tags: ['wissen'], eligible: true });
    expect(preview.files.every((file) => !file.key.startsWith(vault))).toBe(true);
    const selected = ['A.md', 'nested/B.md'].map((key) => preview.parsed.get(key)!);
    expect(store.importMemoryVaultNotes(project.id, selected)).toBe(2);
    const notes = store.snapshot(project.id).notes;
    const a = notes.find((note) => note.title === 'A')!;
    const b = notes.find((note) => note.title === 'B')!;
    const existing = notes.find((note) => note.title === 'Bestehend')!;
    expect(a.body).toContain('[[B]]');
    expect(a.links).toEqual(expect.arrayContaining([b.id, existing.id]));
    expect(existing.body).toBe('leave intact');
    expect(() => store.importMemoryVaultNotes(project.id, [{ title: 'C', body: '', tags: [] }, { title: 'A', body: '', tags: [] }])).toThrow('bereits vorhanden');
    expect(store.snapshot(project.id).notes).toHaveLength(3);
    store.close();
  });

  it('imports only unambiguous links outside code and preserves raw note text', () => {
    const { vault, store, project } = fixture();
    try {
      const make = (title: string) => store.saveNote({ projectId: project.id, title, body: '', tags: [], links: [] });
      make('Duplikat'); make('DUPLIKAT'); make('Beispiel'); const real = make('Überblick');
      const body = '[[Duplikat]] `[[Beispiel]]` [[Überblick]]\n~~~\n[[Beispiel]]\n~~~';
      writeFileSync(join(vault, 'A.md'), '# A\n\n' + body + '\n');
      writeFileSync(join(vault, 'B.md'), '# U\u0308berblick\n\nOther');
      const preview = scanMemoryVault(vault, [real.title]);
      expect(preview.files.find((item) => item.key === 'B.md')?.eligible).toBe(false);
      store.importMemoryVaultNotes(project.id, [preview.parsed.get('A.md')!]);
      expect(store.snapshot(project.id).notes.find((item) => item.title === 'A'))
        .toMatchObject({ body, links: [real.id] });
    } finally { store.close(); }
  });

  it('retains older direct IDs and card references across edits, without restoring deleted wiki links', () => {
    const { store, project } = fixture();
    try {
      const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
        title: 'Decision', description: '' });
      const make = (title: string, body: string, links: string[]) =>
        store.saveNote({ projectId: project.id, title, body, tags: [], links });
      const target = make('Plan', '', []);
      const older = make('Legacy', 'Prose', [target.id, card.id]);
      const wiki = make('Wiki', 'See [[Plan]]', [target.id, card.id]);
      store.saveNote({ ...target, title: 'New plan' });
      expect(store.note(wiki.id).body).toBe('See [[Plan]]');
      expect(store.saveNote({ ...older, body: 'Edited', links: [] }).links).toEqual([target.id, card.id]);
      expect(store.saveNote({ ...wiki, body: 'No note link' }).links).toEqual([card.id]);
      expect(store.saveNote({ ...wiki, body: '[[New plan]]', links: [target.id] }).links).toEqual([target.id, card.id]);
      expect(store.saveNote({ ...wiki, body: '', links: [] }).links).toEqual([card.id]);
    } finally { store.close(); }
  });

  it('retains the original ID link through mixed wiki edits, a restart and removal of the wiki text', () => {
    const data = fixture();
    let store = data.store;
    const projectId = data.project.id;
    try {
      const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Card' });
      const create = (title: string, links: string[] = []) => store.saveNote({ projectId, title, body: 'Original', tags: [], links });
      const direct = create('Plan');
      const wiki = create('Review');
      const legacy = create('Source', [direct.id, card.id]);
      // Reopen the synthetic database with exactly the older note schema and positional rows.
      store.db.exec('DROP TABLE note_direct_links');
      store.close();
      store = new StudioStore(join(data.root, 'studio.sqlite'));
      expect(store.note(legacy.id)).toEqual(legacy);
      const mixed = store.saveNote({ ...legacy, body: 'Original\n\n[[Review]]', links: [wiki.id] });
      expect(mixed.directNoteIds).toEqual([direct.id]);
      expect(new Set(mixed.links)).toEqual(new Set([wiki.id, direct.id, card.id]));
      expect(store.note(direct.id)).toEqual(direct);
      expect(store.note(wiki.id)).toEqual(wiki);
      store.close();
      store = new StudioStore(join(data.root, 'studio.sqlite'));
      expect(store.note(mixed.id)).toEqual(mixed);
      expect(store.snapshot(projectId).notes.find((item) => item.id === mixed.id)).toEqual(mixed);
      const overlap = store.saveNote({ ...mixed, body: '[[Plan]] and [[Review]]', links: [direct.id, wiki.id] });
      expect(overlap.links).toHaveLength(3);
      expect(overlap.directNoteIds).toEqual([direct.id]);
      store.saveNote({ ...direct, title: 'Renamed' });
      // Older clients may send the previous cache even after removing all markup.
      const plain = store.saveNote({ ...overlap, body: 'No more wiki references' });
      expect(new Set(plain.links)).toEqual(new Set([direct.id, card.id]));
      expect(plain.directNoteIds).toEqual([direct.id]);
      const again = store.saveNote({ ...plain, body: 'Example: \\[[Review]]', links: [] });
      expect(again.directNoteIds).toEqual([direct.id]);
      expect(new Set(again.links)).toEqual(new Set([direct.id, card.id]));
      store.deleteNote(direct.id);
      expect(store.note(again.id).directNoteIds).toBeUndefined();
    } finally { store.close(); }
  });

  it('never promotes wiki caches, card IDs or foreign notes to direct references', () => {
    const { store, project, vault } = fixture();
    try {
      const projectId = project.id;
      const other = store.createProject({ name: 'Other', path: vault });
      const foreign = store.saveNote({ projectId: other.id, title: 'Private', body: '', tags: [], links: [] });
      const target = store.saveNote({ projectId, title: 'Target', body: '', tags: [], links: [] });
      const legacy = store.saveNote({ projectId, title: 'Source', body: 'Plain', tags: [], links: [target.id, foreign.id] });
      const withExample = store.saveNote({ ...legacy, body: 'Example: `[[Target]]`', links: [] });
      expect(withExample.directNoteIds).toEqual([target.id]);
      const cached = store.saveNote({ projectId, title: 'Cached', body: '[[Target]]', tags: [], links: [target.id] });
      const staleClient = { ...cached, directNoteIds: [target.id] };
      const removed = store.saveNote({ ...staleClient, body: '[[Missing]]', links: [] });
      expect(removed.directNoteIds).toBeUndefined();
      expect(removed.links).toEqual([]);
      expect(store.saveNote({ ...removed, body: 'Plain' }).links).toEqual([]);
    } finally { store.close(); }
  });

  it('rolls back the text and link cache together if recording a direct reference fails', () => {
    const { store, project } = fixture();
    try {
      const projectId = project.id;
      const target = store.saveNote({ projectId, title: 'Target', body: '', tags: [], links: [] });
      const source = store.saveNote({ projectId, title: 'Source', body: 'Before', tags: [], links: [target.id] });
      store.db.exec(`CREATE TEMP TRIGGER fail_direct_link BEFORE INSERT ON note_direct_links
        BEGIN SELECT RAISE(ABORT, 'direct link failed'); END;`);
      expect(() => store.saveNote({ ...source, body: 'After [[Plan]]', links: [] })).toThrow('direct link failed');
      expect(store.note(source.id)).toEqual(source);
      expect(store.note(target.id)).toEqual(target);
    } finally { store.close(); }
  });

  it('rejects a mixed edit exceeding the combined link limit without changing its source', () => {
    const { store, project } = fixture();
    try {
      const projectId = project.id;
      const target = store.saveNote({ projectId, title: 'Target', body: '', tags: [], links: [] });
      const source = store.saveNote({ projectId, title: 'Source', body: 'Original', tags: [], links: [target.id] });
      const links = Array.from({ length: 100 }, (_, i) => `link-${i}`);
      expect(() => store.saveNote({ ...source, body: '[[New target]]', links })).toThrow('Too many tags or links');
      expect(store.note(source.id)).toEqual(source);
    } finally { store.close(); }
  });

  it('marks oversized files ineligible and detects changed content', () => {
    const { vault, store } = fixture();
    writeFileSync(join(vault, 'ok.md'), '# Okay\n\nFirst');
    writeFileSync(join(vault, 'large.md'), 'a'.repeat(500_001));
    const first = scanMemoryVault(vault, []);
    expect(first.files.find((file) => file.key === 'large.md')).toMatchObject({ eligible: false, reason: 'Datei größer als 500 KB' });
    writeFileSync(join(vault, 'ok.md'), '# Okay\n\nSecond');
    expect(scanMemoryVault(vault, []).fingerprint).not.toBe(first.fingerprint);
    store.close();
  });

  it('limits file count and does not traverse external symlinks', () => {
    const { root, vault, store } = fixture();
    const outside = join(root, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'secret.md'), '# Secret');
    try { symlinkSync(outside, join(vault, 'linked'), 'junction'); } catch { /* Symlink privilege varies on Windows. */ }
    expect(scanMemoryVault(vault, []).files).toEqual([]);
    for (let number = 0; number <= 200; number += 1) writeFileSync(join(vault, `n${number}.md`), '# Sample');
    expect(() => scanMemoryVault(vault, [])).toThrow('mehr als 200');
    store.close();
  });
});
