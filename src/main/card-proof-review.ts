import { createHash } from 'node:crypto';
import { cardFingerprint } from './integration-queue';
import type { StudioStore } from './store';
import type { CardProofCheck as ProofReview } from '../shared/card-checks';

type Link = { criterion: string; current: number | null; qa: string | null; review: string | null };
type Attempt = { started_at: string; ended_at: string | null };
type Report = Attempt & { id: string; status: string; revision: number | null; latest: number; complete: number };
const finished = (attempt: Attempt) => attempt.ended_at !== null && Date.parse(attempt.started_at) <= Date.parse(attempt.ended_at);

/** Read the latest saved attempt, even if incomplete. The live integration check can run Git and reconcile processes. */
function savedTest(store: StudioStore, cardId: string, projectId: string) {
  const test = store.db.prepare(`SELECT t.id, t.state, t.exit_code, t.started_at, t.ended_at, t.script_hash, t.card_fingerprint,
      t.source_head, t.target_head, t.transfer_id, t.manifest_sha256, t.script_name, t.owner_pid IS NULL AS stopped,
      i.source_head AS source, i.target_head AS target, cfg.script_name AS configured,
      (i.source_head = t.source_head AND i.target_head = t.target_head AND i.card_fingerprint = t.card_fingerprint
        AND i.transfer_id IS t.transfer_id AND i.manifest_sha256 IS t.manifest_sha256
        AND cfg.script_name = t.script_name) AS matches
    FROM integration_items i JOIN integration_test_runs t ON t.item_id = i.id AND t.card_id = i.card_id
    LEFT JOIN integration_test_config cfg ON cfg.project_id = i.project_id
    WHERE i.card_id = ? AND i.project_id = ? ORDER BY t.id DESC LIMIT 1`).get(cardId, projectId) as
    (Attempt & { state: string; matches: number | null; card_fingerprint: string; exit_code: number | null; stopped: number }) | undefined;
  return test && { ...test, current: !!test.matches && test.card_fingerprint === cardFingerprint(store, cardId) };
}

/** A local inventory of recorded checks. A link never establishes that an interaction actually worked. */
export function cardProofReview(store: StudioStore, cardId: string): ProofReview {
  return store.db.transaction(() => reviewSnapshot(store, cardId))();
}

function reviewSnapshot(store: StudioStore, cardId: string): ProofReview {
  const card = store.db.prepare('SELECT project_id, content_revision FROM cards WHERE id = ?').get(cardId) as
    { project_id: string; content_revision: number } | undefined;
  if (!card) throw new Error('Karte nicht gefunden.');

  const links = store.db.prepare(`SELECT c.id AS criterion, c.text, e.id, e.kind, e.source_id, e.note,
      e.criterion_text = c.text AS current, CASE WHEN e.kind = 'qa' THEN e.source_id END AS qa, r.id AS review
    FROM card_acceptance_criteria c LEFT JOIN card_acceptance_evidence e ON e.criterion_id = c.id
    LEFT JOIN review_comments r ON e.kind = 'review' AND r.id = e.source_id AND r.card_id = c.card_id
    WHERE c.card_id = ? ORDER BY c.position, c.created_at, c.id, e.linked_at, e.rowid`).all(cardId) as Link[];
  // A later success on another route or viewport cannot resolve a failed attempt.
  const reports = store.db.prepare(`SELECT id, status, content_revision AS revision, page_check, started_at, ended_at, viewport_width, viewport_height,
      row_number() OVER (PARTITION BY requested_url, viewport_width, viewport_height ORDER BY rowid DESC) = 1 AS latest,
      CASE WHEN page_check = 'complete' AND json_valid(diagnostics_json) AND json_valid(page_observations_json)
        THEN json_type(diagnostics_json) = 'array' AND json_array_length(diagnostics_json) = 0
          AND json_type(page_observations_json) = 'array' ELSE 0 END AS complete
    FROM card_qa_reports WHERE card_id = ? AND project_id = ? ORDER BY rowid DESC`).all(cardId, card.project_id) as Report[];
  const test = savedTest(store, cardId, card.project_id);
  const fingerprint = createHash('sha256').update(JSON.stringify([cardId, card, links, reports, test])).digest('hex');
  const result = (state: ProofReview['state'], observation: string, question: string | null): ProofReview =>
    ({ state, observation, question, fingerprint });

  const documented = (r: Report) => r.revision === card.content_revision && r.status === 'passed' && r.complete && finished(r);
  const latest = reports.filter(r => r.latest && r.revision === card.content_revision);
  if (latest.some(r => r.status === 'failed')) return result('failed',
    'Die Browser-QA meldet für mindestens einen aktuellen Seitenaufruf Fehler.',
    'Welche Fehler sind noch offen und was zeigt ein erneuter Aufruf derselben Route in derselben Größe?');
  if (test?.current && test.state === 'failed') return result('failed',
    'Der zuletzt gespeicherte Integrationstest ist fehlgeschlagen.',
    'Woran ist der Integrationstest gescheitert und welches Ergebnis liefert die Wiederholung?');
  if (latest.some(r => !documented(r))) return result('missing',
    'Mindestens eine aktuelle Browser-Prüfung ist unvollständig.',
    'Kannst du die betroffene Route erneut prüfen und den vollständigen Bericht verknüpfen?');
  if (test && (!test.current || test.state === 'stale')) return result('stale',
    'Der letzte Integrationstest ist veraltet oder lässt sich dem aktuellen Stand nicht zuordnen.',
    'Welcher neue Testlauf belegt den aktuellen Integrationsstand?');
  if (test && (test.state !== 'passed' || test.exit_code !== 0 || !test.stopped || !finished(test))) return result('missing',
    'Für den letzten Integrationstest fehlt ein vollständiges Ergebnis.',
    'Wann liegt das abschließende Ergebnis dieses Integrationstests vor?');

  const criteria = [...new Set(links.map(l => l.criterion))];
  if (!criteria.length) return result('missing', 'Auf der Karte fehlen Abnahmekriterien.',
    'Welches konkrete Ergebnis soll sich bei der Abnahme beobachten lassen?');
  const byId = new Map(reports.map(r => [r.id, r]));
  for (const [index, id] of criteria.entries()) {
    const n = index + 1;
    const sources = links.filter(l => l.criterion === id && (l.review || l.qa && byId.has(l.qa)));
    const current = sources.filter(l => l.current);
    const qa = current.flatMap(l => l.qa ? [byId.get(l.qa)!] : []);
    if (qa.some(documented)) continue;
    if ((sources.length && !current.length) || qa.some(r => r.revision !== card.content_revision)) return result('stale',
      `Der Beleg für Kriterium ${n} lässt sich dem aktuellen Kartenstand nicht zuordnen.`,
      `Welcher neue Bericht belegt Kriterium ${n} in der aktuellen Fassung?`);
    return result('missing', current.some(l => l.review)
      ? `Für Kriterium ${n} liegt ein Review-Kommentar vor. Ein aktueller Prüfbericht fehlt.`
      : `Für Kriterium ${n} fehlt ein geeigneter verknüpfter Prüfbericht.`,
      `Welchen aktuellen Browser-QA-Bericht kannst du mit Kriterium ${n} verknüpfen?`);
  }
  const scope = criteria.length === 1 ? 'das Kriterium' : `alle ${criteria.length} Kriterien`;
  return result('documented',
    `Für ${scope} ist Browser-QA ohne erfasste Lade- oder Konsolenfehler verknüpft. Das allein bestätigt keine Interaktionen.`, null);
}
