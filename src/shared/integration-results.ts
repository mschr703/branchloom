import type { IntegrationState } from './integration-queue';

export interface IntegrationResultEntry {
  cardId: string;
  title: string;
  sourceKind: 'local-run' | 'member-transfer';
  transferId: string | null;
  state: IntegrationState;
  reason: string | null;
  sourceHead: string;
  targetHead: string;
  targetBranch: string;
  integratedHead: string | null;
  approvalMode: 'manual' | 'automatic' | null;
  reviewMode?: 'human' | 'queue-unattended' | null;
  updatedAt: string;
  review: { reviewedAt: string; matchesSavedSnapshot: boolean } | null;
  test: { scriptName: string; state: string; exitCode: number | null; endedAt: string | null;
    matchesSavedSnapshot: boolean } | null;
  qa: { reportId: string; status: 'passed' | 'failed' | 'error'; endedAt: string;
    screenshotAvailable: boolean; viewportWidth: number; viewportHeight: number;
    checkoutRelation: 'matching-source' | 'different-source' | 'unverified' } | null;
  gitPresence: 'present' | 'missing' | 'unverified' | null;
  currentTargetHead: string | null;
}

export interface IntegrationResultFolder {
  projectId: string;
  projectName: string;
  generatedAt: string;
  entries: IntegrationResultEntry[];
  omittedCount: number;
  history: Array<IntegrationResultEntry & { attemptId: number; archivedAt: string; cardFingerprint: string;
    /** A person took it out of the project again. */
    takenBackAt?: string;
    tests: Array<NonNullable<IntegrationResultEntry['test']> & { outputTail: string }> }>;
  omittedHistoryCount: number;
}

const singleLine = (value: string) => value.replace(/[\r\n\t]+/gu, ' ').replace(/\s+/gu, ' ').trim();
const md = (value: string) => singleLine(value).replace(/[\\`*_\[\]<>|]/gu, '\\$&');
const short = (value: string) => value.slice(0, 12);

/** Human-readable copy of the stored queue and evidence; it never claims an unverified Git outcome. */
export function integrationResultsMarkdown(folder: IntegrationResultFolder): string {
  const integrated = folder.entries.filter((entry) => entry.state === 'integrated');
  const open = folder.entries.filter((entry) => entry.state !== 'integrated');
  const lines = [`# Integrationsergebnisse: ${md(folder.projectName)}`, '',
    `Erstellt: ${folder.generatedAt}`, `Übernommen: ${integrated.length} · Offen: ${open.length}`, ''];
  const append = (entry: IntegrationResultEntry) => {
    const target = entry.integratedHead ? ` → \`${short(entry.integratedHead)}\`` : '';
    lines.push(`- **${md(entry.title)}** (\`${short(entry.sourceHead)}\`${target}, ${md(entry.targetBranch)})`);
    if (entry.sourceKind === 'member-transfer') lines.push(`  - Quelle: ausdrücklich geteiltes Mitgliederergebnis${entry.transferId ? ` (\`${short(entry.transferId)}\`)` : ''}.`);
    lines.push(`  - Zustand: ${entry.state}; Freigabe: ${entry.approvalMode ?? 'nicht gespeichert'}; aktuelles Ziel: ${entry.gitPresence ?? 'nicht geprüft'}${entry.currentTargetHead ? ` (\`${short(entry.currentTargetHead)}\`)` : ''}.`);
    lines.push(`  - Diff-Prüfung: ${entry.review ? `${entry.review.matchesSavedSnapshot ? 'für gespeicherten Stand belegt' : 'anderer Stand'} am ${entry.review.reviewedAt}` : entry.reviewMode === 'queue-unattended' ? 'per freigegebenem Queue-Nachtlauf ohne Einzelreview übernommen' : 'kein Beleg'}; Test: ${entry.test ? `${entry.test.state} (${md(entry.test.scriptName)}, Exit ${entry.test.exitCode ?? 'unbekannt'})${entry.test.matchesSavedSnapshot ? '' : ', anderer Stand'}` : 'kein Beleg'}.`);
    if (entry.qa) lines.push(`  - Browser-QA: ${entry.qa.status} am ${entry.qa.endedAt}; Screenshot ${entry.qa.screenshotAvailable ? 'gespeichert' : 'nicht gespeichert'}; Checkout ${entry.qa.checkoutRelation === 'matching-source' ? 'beobachteter Quell-Commit' : entry.qa.checkoutRelation === 'different-source' ? 'anderer Quell-Commit' : 'nicht zuordenbar'}. Die vom Dev-Server ausgelieferte Version ist dadurch nicht belegt.`);
    if (entry.reason) lines.push(`  - Blocker: ${md(entry.reason)}`);
  };
  lines.push('## Übernommen');
  if (!integrated.length) lines.push('Keine übernommenen Karten.');
  for (const entry of integrated) append(entry);
  lines.push('', '## Offen');
  if (!open.length) lines.push('Keine offenen Integrationen.');
  for (const entry of open) append(entry);
  if (folder.omittedCount) lines.push('', `${folder.omittedCount} ältere Einträge sind in dieser Ansicht nicht enthalten.`);
  lines.push('', '## Frühere Integrationsversuche');
  if (!folder.history.length) lines.push('Noch keine ersetzten Versuche.');
  for (const entry of folder.history) {
    lines.push(`### Versuch ${entry.attemptId} · archiviert ${entry.archivedAt}`);
    lines.push(`Kartenstand: \`${short(entry.cardFingerprint)}\`; Zielbasis: \`${short(entry.targetHead)}\`.`);
    append(entry);
    if (entry.takenBackAt) lines.push(`  - Zurückgenommen: ${entry.takenBackAt}.`);
    if (entry.tests.length) {
      lines.push(`  - Gespeicherte Testläufe (${entry.tests.length}, in Ausführungsreihenfolge):`);
      for (const test of entry.tests) lines.push(`    - ${md(test.scriptName)}: ${md(test.state)}; Exit ${test.exitCode ?? 'unbekannt'}; Ende ${test.endedAt ?? 'nicht belegt'}; ${test.matchesSavedSnapshot ? 'gespeicherter Stand' : 'anderer Stand'}.`);
    } else lines.push('  - Gespeicherte Testläufe: keine.');
    lines.push('  - Browser-QA: diesem früheren Versuch ist kein Bericht zugeordnet.');
  }
  if (folder.omittedHistoryCount)
    lines.push('', `${folder.omittedHistoryCount} weitere frühere Versuche sind in dieser Ansicht nicht enthalten.`);
  return `${lines.join('\n')}\n`;
}
