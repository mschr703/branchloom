import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it, onTestFinished } from 'vitest';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { StudioStore } from '../../src/main/store';

// A bike rental service with web bookings, staffed pickup stations and a workshop.
const topics = [
  'Stationssuche', 'Verfügbarkeitskalender', 'Reservierung', 'Zahlung', 'Stornierung',
  'Kautionsrückgabe', 'Rabattcode', 'Buchungsbestätigung', 'Fahrradübergabe', 'Schadensmeldung',
  'Werkstattauftrag', 'Rückgabestation', 'Rechnung', 'Kundenkonto', 'Flottenverwaltung',
  'Tarifwechsel', 'Mitfahrerliste', 'Warteliste', 'Tourenbuchung', 'Tagesabschluss',
];
const tasks = [
  'Pflichtfelder mit dem Betrieb abstimmen', 'Datenmodell und Beispielwerte festlegen',
  'Bestehende Daten beim Import prüfen', 'Lesezugriff für Aushilfen beschränken',
  'Entwurf bei Verbindungsabbruch sichern', 'Schreibzugriffe auf den eigenen Standort begrenzen',
  'Doppelte Anfragen nach Zeitüberschreitung abfangen', 'API mit der mobilen App verbinden',
  'Fehlenden Datensatz verständlich erklären', 'Formular auf schmalen Geräten anpassen',
  'Farbkontrast der Schaltflächen erhöhen', 'Tastaturbedienung mit sichtbarem Fokus ermöglichen',
  'Ladezustand bei langsamer Verbindung anzeigen', 'Datumswechsel um Mitternacht testen',
  'Gleichzeitige Änderungen an zwei Schaltern testen', 'Abbruch vor dem Speichern testen',
  'Offline-Rückkehr im Außendienst erproben', 'Antwortzeit bei hohem Andrang messen',
  'Hilfetext für das Stationsteam schreiben', 'Abnahme mit dem Pilotstandort durchführen',
];
const duplicates = [[0, 399], [9, 381], [23, 366]] as const;
const trelloId = (n: number) => n.toString(16).padStart(24, '0');

function importBoard(count: 400 | 5000) {
  const root = mkdtempSync(join(tmpdir(), 'planning-trello-'));
  const source = new StudioStore(join(root, 'source.sqlite'));
  onTestFinished(() => {
    source.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const projectId = source.createProject({ name: 'Radverleih', path: root }).id;
  const lists = ['Rückmeldungen', 'Produktideen', 'Umsetzung', 'Pilotbetrieb']
    .map((name, i) => ({ name, id: trelloId(10 + i) }));
  const columns = lists.map(({ name }) => source.createColumn({ projectId, name }));
  const cards = Array.from({ length: count }, (_, i) => {
    // Interleave product areas and disciplines instead of pre-sorting the input by topic.
    const n = (137 * i) % 400;
    const topic = topics[n % topics.length]!;
    const task = tasks[Math.floor(n / topics.length)]!;
    const area = count === 400 ? '' : 'Region ' + (1 + Math.floor(i / 400)) + ' · ';
    return { id: trelloId(100 + i), idList: lists[Math.floor(i * lists.length / count)]!.id,
      name: area + topic + ' – ' + task, desc: 'Pilot Radverleih. ' + task + ' für ' + topic + '.', closed: false };
  });
  for (const [first, other] of duplicates) {
    cards[other]!.name = cards[first]!.name;
    cards[other]!.desc = cards[first]!.desc;
  }
  const json = JSON.stringify({ id: trelloId(1), name: 'Radverleih', lists, cards });
  const preview = source.previewTrelloImport({ projectId, json });
  expect(preview).toMatchObject({ total: count, eligible: count, duplicates: 0 });
  const imported = source.acceptTrelloImport({ projectId, json, fingerprint: preview.fingerprint,
    columnId: columns[0]!.id, columnByListId: Object.fromEntries(lists.map((list, i) => [list.id, columns[i]!.id])),
    sourceIds: preview.cards.map(c => c.sourceId) });
  expect(imported.created).toHaveLength(count);
  return { root, projectId, source, json, imported: imported.created, columns };
}

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX === '1')(
  'plans 400 imported Trello cards with Codex, synthesizes the batches and applies only to a copy', async () => {
    const { source, root, projectId, imported, columns, json } = importBoard(400);
    const original = source.snapshot(projectId).cards;
    const file = join(root, 'trial.sqlite');
    await source.db.backup(file);
    let store = new StudioStore(file);
    let service = new ProjectPlanningService(store, {} as never);
    try {
      const read = () => service.handle({ projectId, action: 'read' });
      const before = await read();
      expect(before.cards.map(c => c.id)).toEqual(imported.map(c => c.id));
      const agent = store.agents().find(a => a.kind === 'codex' && a.command === 'codex' && a.enabled)!;
      expect(before.agents.some(a => a.id === agent.id)).toBe(true);
      let plan = await service.handle({ projectId, action: 'start', confirmed: true, digest: before.digest,
        agentId: agent.id, goal: 'Plane den Pilotbetrieb für den Radverleih. Zuerst zuverlässig reservieren und bezahlen, ' +
          'dann Übergabe und Rückgabe erproben. Zeige echte Abhängigkeiten und Dubletten. Plane Tests vor dem Pilotstart.' });
      const jobId = plan.jobId!;
      expect(plan.status).toBe('running');
      const until = Date.now() + 46 * 60_000;
      while (plan.status === 'running' && Date.now() < until) {
        await delay(1500);
        const previous = plan.completed;
        plan = await service.handle({ projectId, action: 'status', jobId });
        if (previous !== plan.completed) console.info('Trello planning', plan.completed, '/', plan.total, 'calls,', plan.covered, 'cards');
      }
      // Five real batches of 80 titles, followed by one cross-batch synthesis.
      expect(plan, 'Last completed call ' + plan.completed + ', error ' + plan.error).toMatchObject({
        status: 'ready', covered: 400, completed: 6, total: 7, digest: before.digest,
      });
      const rows = plan.suggestions;
      expect(rows).toHaveLength(400);
      expect(new Set(rows.map(r => r.id))).toEqual(new Set(imported.map(c => c.id)));
      const classified = rows.filter(r => r.phase.trim() && r.reason.trim());
      console.info('Trello classifications', classified.length, 'fallbacks', plan.unclassified.length,
        'dependencies', rows.reduce((sum, r) => sum + r.after.length, 0), 'duplicates', rows.filter(r => r.duplicateOf).length);
      expect(classified.length).toBeGreaterThanOrEqual(360);
      expect(classified.length + plan.unclassified.length).toBe(400);
      expect(new Set(classified.map(r => r.phase)).size).toBeGreaterThan(1);
      const byId = new Map(rows.map(r => [r.id, r]));
      for (const [first, other] of duplicates) {
        expect(imported[first]!.columnId).not.toBe(imported[other]!.columnId);
        expect(byId.get(imported[other]!.id)?.duplicateOf).toBe(imported[first]!.id);
      }
      const seen = new Set<string>();
      for (const row of rows) {
        expect(row.after.every(id => seen.has(id))).toBe(true);
        seen.add(row.id);
      }
      expect(store.snapshot(projectId).cards).toEqual(original);
      expect((await read()).cards).toEqual(before.cards);
      const edits = rows.map(({ id, priority, after }) => ({ id, priority, after }));
      const applied = await service.handle({ projectId, action: 'apply', jobId, digest: before.digest,
        confirmed: true, edits, reorder: true });
      expect(applied).toMatchObject({ status: 'applied', applied: 400 });
      expect(applied.digest).not.toBe(before.digest);
      const expected = columns.flatMap(column => {
        const ids = new Set(before.cards.filter(c => c.columnId === column.id).map(c => c.id));
        return rows.filter(r => ids.has(r.id)).map(r => r.id);
      });
      expect(applied.cards.map(c => c.id)).toEqual(expected);
      for (const card of applied.cards) {
        const row = byId.get(card.id)!;
        expect(card.priority).toBe(row.priority);
        expect(new Set(card.after)).toEqual(new Set(row.after));
      }
      service.dispose();
      store.close();
      store = new StudioStore(file);
      service = new ProjectPlanningService(store, {} as never);
      const reopened = await read();
      expect(reopened.status).toBe('idle');
      expect(reopened.cards).toEqual(applied.cards);
      expect(store.previewTrelloImport({ projectId, json }).duplicates).toBe(400);
      expect(store.snapshot(projectId).sessions).toHaveLength(0);
      expect(source.snapshot(projectId).cards).toEqual(original);
    } finally {
      service.dispose();
      store.close();
    }
  }, 48 * 60_000);

it('reads 5000 imported Trello cards without starting a model', async () => {
  const { projectId, source, imported } = importBoard(5000);
  const service = new ProjectPlanningService(source, {} as never);
  try {
    const state = await service.handle({ projectId, action: 'read' });
    expect(state).toMatchObject({ status: 'idle', covered: 0, completed: 0, canPlan: true, canApply: true,
      excluded: { archived: 0, completed: 0, locked: 0 }, suggestions: [] });
    expect(state.cards.map(c => c.id)).toEqual(imported.map(c => c.id));
    expect(source.db.prepare('SELECT COUNT(*) FROM sessions').pluck().get()).toBe(0);
  } finally { service.dispose(); }
}, 90_000);
