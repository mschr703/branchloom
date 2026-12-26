import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { resolveExecutable } from '../../src/main/cli';
import { CreationService } from '../../src/main/creation-service';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { modelParts } from '../../src/shared/block-model';
import { madeKind } from '../../src/shared/creations';

// Explicit opt-in only. This uses the local CLI twice in a disposable project.
it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX === '1')('drafts, revises and delivers an original game map with Codex', async () => {
  const executable = resolveExecutable('codex');
  if (!executable) throw new Error('Codex CLI unavailable');
  const root = mkdtempSync(join(tmpdir(), 'branchloom-map-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const projectId = store.createProject({ name: 'Synthetic islands', path: root }).id;
    const agent = store.saveAgent({ name: 'Builder', kind: 'codex', command: executable, args: [], model: null, enabled: true });
    store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: 'low' });
    const service = new CreationService({ store, remote: {} as never, owner: async () => null, raster: async () => { throw new Error('No pictures'); } });
    const draw = async (words: string, basis?: string) => {
      let view = await service.handle({ projectId, action: 'draw', kind: 'map', words, language: 'de', basis });
      while (view.asking) {
        await delay(500);
        view = await service.handle({ projectId, action: 'read' });
      }
      expect(view.failure).toBeUndefined();
      expect(view.collection).toHaveLength(0);
      const round = view.rounds.at(-1)!;
      expect(round.icons.every(item => madeKind(item) === 'map')).toBe(true);
      console.info('Map suggestions, parts per layout', round.icons.map(item => modelParts(item.model!).length));
      return round.icons[0]!;
    };
    const first = await draw('Kleine flache Hafeninsel mit Anlegestelle im Süden, kurzem Weg und einem Leuchtturm im Norden. Fünf bis acht einfache Blöcke.');
    const changed = await draw('Setz am Weg zusätzlich einen leuchtend gelben Wegweiser ohne Text.', first.id);
    expect(changed.model).not.toEqual(first.model);
    const creationId = changed.id;
    const kept = await service.handle({ projectId, action: 'keep', creationId });
    expect(kept.collection).toMatchObject([{ id: creationId, kind: 'map', model: changed.model }]);
    const cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Hafen' }).id;
    const linked = await service.handle({ projectId, action: 'hangCreation', creationId, cardId, on: true });
    expect(linked.collection[0]!.cards).toContain(cardId);
    const glb = await service.file({ projectId, creationId, format: 'glb' });
    const xml = await service.file({ projectId, creationId, format: 'rbxmx' });
    expect(glb.bytes.subarray(0, 4).toString()).toBe('glTF');
    expect(xml.bytes.toString()).toContain('<Item class="Part"');
    expect(xml.bytes.toString()).not.toContain('class="Script"');
  } finally { store.close(); removeFolder(root); }
}, 600_000);
