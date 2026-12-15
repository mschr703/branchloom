import type { CardDisclosureMonitor } from '../shared/card-disclosure-check';
import type { SpecialistFinding, SpecialistRole } from '../shared/card-specialists';
import type { StudioStore } from './store';
import type { VisualCheckService } from './visual-check-service';
import { apiContractLiveChecks, latestApiContractVersion } from './api-contract';
import { cardProofReview } from './card-proof-review';

export type VisualSources = Pick<VisualCheckService, 'deliverySource'>;
interface Evidence extends SpecialistFinding { key?: string }

function count(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error();
  return value;
}

function qa(store: StudioStore, cardId: string): Evidence {
  const proof = cardProofReview(store, cardId);
  const saved = store.db.prepare(`SELECT
    (SELECT COUNT(*) FROM card_acceptance_criteria WHERE card_id = c.id) criteria,
    (SELECT COUNT(*) FROM card_qa_reports WHERE card_id = c.id AND project_id = c.project_id
      AND content_revision = c.content_revision) reports,
    EXISTS(SELECT 1 FROM integration_test_runs t JOIN integration_items i ON i.id = t.item_id
      WHERE i.card_id = c.id AND t.card_id = c.id AND i.project_id = c.project_id) integration
    FROM cards c WHERE c.id = ?`).get(cardId) as { criteria: number; reports: number; integration: number };
  const source = [
    saved.criteria && `${saved.criteria} ${saved.criteria === 1 ? 'Kriterium' : 'Kriterien'}`,
    saved.reports && `${saved.reports} ${saved.reports === 1 ? 'Browserbericht' : 'Browserberichte'} zum Kartenstand`,
    saved.integration && 'Integrationstest',
  ].filter(Boolean).join(' · ') || undefined;
  return { role: 'qa', key: proof.fingerprint, source, observation: proof.observation, question: proof.question,
    state: proof.state === 'failed' ? 'attention' : proof.state === 'documented' ? 'recorded' : proof.state };
}

/** Inspect only the latest retained screenshot. The visual service checks for superseding reports and identical pixels. */
function design(store: StudioStore, visual: VisualSources, cardId: string): Evidence {
  const row = store.db.prepare(`SELECT q.id, q.viewport_width width, q.viewport_height height FROM card_qa_reports q
    JOIN cards c ON c.id = q.card_id AND c.project_id = q.project_id
    WHERE q.card_id = ? AND q.screenshot_png IS NOT NULL
    ORDER BY q.rowid DESC LIMIT 1`).get(cardId) as { id: string; width: number; height: number } | undefined;
  const role = 'design';
  if (!row) return { role, state: 'missing', observation: 'Es fehlt eine gespeicherte Browser-Aufnahme.',
    question: 'Welche Ansicht und welche Fenstergröße zeigen die geänderte Bedienung am besten?' };
  const { obsolete, result, key, endedAt } = visual.deliverySource({ cardId, reportId: row.id });
  const size = `${count(row.width)} × ${count(row.height)} px`;
  const source = { role, reportId: row.id, key, checkedAt: endedAt, source: 'Letzte Aufnahme · ' + size } as const;
  if (obsolete) return { ...source, state: 'stale', observation: 'Die letzte Aufnahme ist überholt oder keinem aktuellen Kartenstand zugeordnet.',
    question: `Wie sieht die geänderte Seite heute bei ${size} aus?` };
  if (!result) return { ...source, state: 'missing', observation: `Für die Aufnahme bei ${size} fehlt eine Designbewertung.`,
    question: `Sind bei ${size} alle Beschriftungen vollständig lesbar und die Bedienelemente erreichbar?` };
  return { ...source, key: key + result.finishedAt, state: result.question ? 'attention' : 'recorded',
    observation: result.question ? `Die Bildprüfung bei ${size} enthält eine Rückfrage.`
      : `Die Bildprüfung bei ${size} ergab keine Rückfrage. Sie belegt keine Bedienabläufe.`,
    question: null };
}

function privacy(cardId: string, monitor?: CardDisclosureMonitor): Evidence {
  const role = 'disclosure';
  if (!monitor) throw new Error();
  if (monitor.pending) return { role, state: 'pending', observation: 'Die lokale Prüfung der Commits steht noch aus.', question: null };
  const result = monitor.result;
  if (!result) return { role, state: 'missing', observation: 'Es fehlt eine aktuelle Prüfung der Commits auf vertrauliche Inhalte.',
    question: 'Welche Änderungen sind für die lokale Prüfung auf vertrauliche Inhalte vorgesehen?' };
  if (!('fingerprint' in result)) {
    if (result.state !== 'stale') throw new Error();
    return { role, state: 'stale', observation: 'Der letzte Befund gilt für einen anderen Stand.',
      question: 'Welche Commits umfasst die neue Prüfung auf vertrauliche Inhalte?' };
  }
  if (result.cardId !== cardId) throw new Error();
  const source = { role, key: result.fingerprint, checkedAt: result.checkedAt,
    source: 'Commits · ' + result.targetHead.slice(0, 8) + ' → ' + result.sourceHead.slice(0, 8) } as const;
  const categories = { credential: 'mögliche Zugangsdaten', 'sensitive-path': 'vertrauliche Pfade',
    metadata: 'Hinweise im Protokoll', unreadable: 'Prüflücken' };
  const counts = result.findings.map(item => `${categories[item.category]} (${count(item.count)})`).join(', ');
  const scope = `${count(result.scannedBlobs)} ${result.scannedBlobs === 1 ? 'Dateiversion' : 'Dateiversionen'} lokal geprüft.`;
  if (result.state === 'clear' && !counts) return { ...source, state: 'recorded',
    observation: scope + ' Keine bekannten Muster gefunden. Das deckt nur die geprüften Inhalte ab.', question: null };
  return { ...source, state: 'attention',
    observation: scope + (result.state === 'incomplete' ? ' Prüfung unvollständig.' : '') +
      (counts ? ' Hinweise auf ' + counts + '.' : ' Es gibt Hinweise auf sensible Inhalte.'),
    question: result.state === 'incomplete'
      ? 'Welche Inhalte ließen sich lokal nicht vollständig prüfen und wie lässt sich die Lücke vor dem Teilen schließen?'
      : 'Sind die Hinweise auch in Zwischenständen geklärt? Bitte nur die Maßnahmen nennen, keine vertraulichen Werte.' };
}

/** Only known JSON types can enter the text request. Paths and response values stay in the API panel. */
function fieldType(value: string) {
  switch (value) {
    case 'string': return 'Text';
    case 'number': return 'eine Zahl';
    case 'boolean': return 'einen Wahrheitswert';
    case 'array': return 'eine Liste';
    case 'object': return 'ein Objekt';
    case 'null': return 'null';
  }
}

/** A local project endpoint can be a mock. Its response is never proof of this card's implementation. */
function architecture(store: StudioStore, cardId: string, projectId: string): Evidence {
  const role = 'architecture';
  const latest = latestApiContractVersion(store, projectId);
  const binding = store.db.prepare('SELECT revision, bound_at FROM card_api_contract_bindings WHERE card_id = ? AND project_id = ?')
    .get(cardId, projectId) as { revision: number; bound_at: string } | undefined;
  if (!binding || !latest) return { role, state: 'missing',
    observation: latest ? 'Die Karte ist keinem API-Vertrag zugeordnet.' : 'Im Projekt gibt es noch keinen API-Vertrag.',
    question: 'Welche Daten tauschen die beteiligten Komponenten aus und wie behandeln sie fehlende Werte?' };
  const revision = count(binding.revision);
  const source = { role, contract: { revision }, source: 'Vertragsbindung · Revision ' + revision,
    key: binding.bound_at + latest.fingerprint } as const;
  if (revision !== latest.revision) return { ...source, state: 'stale', checkedAt: binding.bound_at,
    observation: `Die Karte nutzt Revision ${revision}. Im Projekt gilt Revision ${count(latest.revision)}.`,
    question: `Welche Felder und Fehlerfälle müssen vor dem Wechsel auf Revision ${latest.revision} angepasst werden?` };
  const check = apiContractLiveChecks(store, projectId).find(item => item.current && item.revision === revision);
  if (!check) return { ...source, state: 'missing', checkedAt: binding.bound_at,
    observation: `Die Karte nutzt Revision ${revision}. Es fehlt ein lokaler HTTP-Bericht zu dieser Revision.`,
    question: `Welche Antwort liefert die lokale Anwendung für den Erfolgsfall und den Fehlerfall aus Revision ${revision}?` };
  if (check.fingerprint !== latest.fingerprint || !Number.isFinite(Date.parse(check.checkedAt))) throw new Error();
  const report = { ...source, contract: { revision, checkId: check.id }, source: 'Letzter Projektaufruf · Revision ' + revision,
    key: source.key + check.id, checkedAt: check.checkedAt };
  if (check.status === null) return { ...report, state: 'attention',
    observation: `Beim letzten lokalen Vergleich mit Revision ${revision} kam keine HTTP-Antwort an.`,
    question: 'Wie lässt sich die lokale Schnittstelle für den Vertragsvergleich wieder erreichen?' };
  const status = count(check.status);
  if (!check.valid || check.mismatches.length) {
    const mismatch = check.mismatches.find(item => fieldType(item.expected) && fieldType(item.actual));
    const detail = mismatch
      ? `Die lokale Antwort (HTTP ${status}) lieferte ${fieldType(mismatch.actual)}. Revision ${revision} erwartet an dieser Stelle ${fieldType(mismatch.expected)}.`
      : `Die lokale Antwort (HTTP ${status}) weicht von Revision ${revision} ab.`;
    return { ...report, state: 'attention', observation: detail,
      question: mismatch ? `Wie bleiben die Datentypen beim Senden und Lesen der Antwort mit Revision ${revision} vereinbar?`
        : `Wo weichen Status, Pflichtfelder oder Datentypen von Revision ${revision} ab?` };
  }
  return { ...report, state: 'recorded',
    observation: `Die lokale Antwort (HTTP ${status}) passt zu Revision ${revision}. Sie kann von einem Mock stammen und belegt keinen bestimmten Kartenstand.`,
    question: null };
}

export function specialistEvidence(store: StudioStore, visual: VisualSources, cardId: string, projectId: string,
  roles: SpecialistRole[], monitor?: CardDisclosureMonitor) {
  return roles.map((role): Evidence => {
    try {
      switch (role) {
        case 'qa': return qa(store, cardId);
        case 'design': return design(store, visual, cardId);
        case 'disclosure': return privacy(cardId, monitor);
        case 'architecture': return architecture(store, cardId, projectId);
      }
    } catch {
      return { role, state: 'unavailable', observation: 'Der Beleg ließ sich nicht verlässlich zuordnen.', question: null };
    }
  });
}
