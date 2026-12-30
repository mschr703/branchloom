import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { TeamManagerCoordinationOverview, TeamManagerGroupStatus, TeamManagerProposal } from '../shared/team-manager-coordination';
import { finishedGroup, hiddenResults, jointTest, reportTime, reviewableGroup } from './team-manager-evidence';
import { TEAM_RUN_WAITING } from '../shared/team-run-gate';
import { obviousTerminalColumnName } from '../shared/review-destination';
import type { LanguagePreference } from './language';
import { jointDiscrepancy } from './manager-joint-checks';
import { areaConflict } from './team-work-areas';
import { needsFreshResult, needsOverlapReview, teamWaitDetail } from './components/joint-message-language';
import { hintText } from './components/manager-hint-language';

type Card = CollaborativeTeamBoard['cards'][number];
export type ManagerSignal = {
  id: string;
  kind: 'uncertain' | 'question' | 'failed' | 'joint' | 'area' | 'changed' | 'blocked' | 'duplicate' | 'related' | 'handoff' | 'check';
  title: string;
  reason: string;
  /** The reason as the host or this file words it, the same in every language. */
  cause: string;
  next: string;
  target: string;
  cards: Card[];
  group?: TeamManagerGroupStatus;
  proposal?: TeamManagerProposal;
  results?: 'review' | 'report';
};
const priority: Record<ManagerSignal['kind'], number> = {
  uncertain: 0, question: 1, failed: 2, joint: 2, changed: 3, blocked: 4, area: 4, duplicate: 5, related: 6, handoff: 7, check: 8,
};
const normal = (text: string) => text.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
const occupied = (c: Card) => Boolean(c.runningSince || c.memberRun);

function problem(group: TeamManagerGroupStatus, cards: Card[], language: LanguagePreference): ManagerSignal | null {
  const t = hintText.speak(language);
  const { groupId, runs, detail, check, combinedTest } = group;
  const item = (kind: ManagerSignal['kind'], title: string, next: string, target = cards[0]!.id): ManagerSignal =>
    ({ id: 'group/' + groupId, kind, title, reason: t.message(detail), cause: detail, next, target, cards, group });
  const because = (cause: keyof typeof hintText.book) => ({ reason: t(cause), cause });
  const uncertain = runs.find(r => r.state === 'uncertain');
  if (uncertain) return item('uncertain', t('Lauf ohne aktuelle Bestätigung'),
    t('Prüfe auf dem ausführenden Gerät, ob der Agent noch läuft. Warte damit, die Karte erneut zu starten.'), uncertain.cardId);
  if (group.stale) return item('changed', t('Absprache prüfen'),
    t('Vergleiche die aktuellen Aufträge mit der Absprache, bevor die Agenten weiterarbeiten.'));
  if (group.state === 'blocked') return item('blocked', t('Zusammenarbeit blockiert'),
    t('Öffne die beteiligten Karten und prüfe die Absprache und die letzten Laufbelege.'));
  if (group.state === 'failed') {
    const failed = runs.find(r => r.state === 'failed');
    if (failed) return item('failed', t('Lauf abgebrochen oder fehlgeschlagen'),
      t('Öffne den letzten Lauf auf dem ausführenden Gerät und prüfe den ersten Fehler.'), failed.cardId);
    if (combinedTest?.state === 'failed') return item('failed', t('Gemeinsamer Test fehlgeschlagen'),
      t('Prüfe den ersten Fehler im Bericht für den Stand {0}.', combinedTest.head.slice(0, 10)));
    if (check?.kind === 'join-point') return item('failed', t('Anschluss passt nicht'),
      t('Vergleiche Position, Richtung und Maße beider Seiten mit der Absprache.'));
    if (check) return item('failed', t('Feldprüfung fehlgeschlagen'),
      t('Vergleiche die Zuordnung mit den Datensätzen. Auf der Datenkarte kannst du eine begrenzte Nacharbeit prüfen.'),
      check.recordsCardId);
    return item('failed', t('Ergebnisse passen noch nicht zusammen'), t('Prüfe den letzten Bericht und die beteiligten Karten.'));
  }
  if ((group.state === 'unchecked' || group.state === 'passed') && finishedGroup(group) && !jointTest(group) && !hiddenResults(group)) {
    if (!reviewableGroup(group)) return item('check', t('Prüfnachweis fehlt'),
      t('Öffne die beteiligten Karten und prüfe, welche Nachweise zum aktuellen Stand vorliegen.'));
    const discrepancy = jointDiscrepancy(group, new Map(cards.map(c => [c.id, c])), language);
    if (discrepancy) return { ...item('joint', discrepancy.title, discrepancy.next), reason: discrepancy.reason, cause: discrepancy.reason, results: 'report' };
    const shared = reportTime(group, new Map(cards.map(c => [c.id, c.coordination])));
    if (shared) return {
      ...item('check', t('Prüfbericht geteilt'), t('Prüfe im Bericht, welche Dateien und Felder gemeinsam geprüft wurden.')),
      ...because('Ein Funktionstest des gemeinsamen Stands ist noch nicht belegt.'), results: 'report',
    };
    return {
      ...item('check', group.check?.point ? t('Anschluss passt · Funktionstest offen') : group.check ? t('Felder passen · Funktionstest offen') : t('Gemeinsamer Test nicht belegt'),
        t('Vergleiche die Beiträge der Agenten und prüfe, ob sie gemeinsam funktionieren.')),
      results: 'review',
    };
  }
  return null;
}

/** All references must still belong to this board. Never infer a launch, a defect or completion from a title. */
export function managerSignals(board: CollaborativeTeamBoard, overview: TeamManagerCoordinationOverview | null,
  language: LanguagePreference = 'de'): ManagerSignal[] {
  const t = hintText.speak(language);
  const because = (cause: keyof typeof hintText.book) => ({ reason: t(cause), cause });
  const terminal = new Set(board.columns.filter(c => obviousTerminalColumnName(c.name)).map(c => c.id));
  const active = board.cards.filter(c => !c.completedAt && !terminal.has(c.columnId));
  const cards = new Map(active.map(c => [c.id, c]));
  const signals: ManagerSignal[] = [];
  const covered = new Set<string>();
  const add = (s: ManagerSignal) => {
    if (!s.cards.length || !s.cards.some(c => c.id === s.target)) return;
    signals.push(s);
    for (const card of s.cards) covered.add(card.id);
  };
  const sets = new Map<string, Card[]>();
  const byTitle = new Map<string, Card[]>();
  for (const card of active) {
    if (card.coordination) {
      const id = card.coordination.id;
      if (!sets.has(id)) sets.set(id, []);
      sets.get(id)!.push(card);
    }
    const label = normal(card.title);
    if (label.length < 16 || label.split(' ').length < 3) continue;
    if (!byTitle.has(label)) byTitle.set(label, []);
    byTitle.get(label)!.push(card);
  }
  for (const [id, linked] of sets) {
    const count = linked[0]!.coordination!.openQuestions;
    if (count < 1 || !linked.every(c => c.coordination!.openQuestions === count)) continue;
    const target = linked.find(c => (c.coordination!.askedHere ?? count) < count) ?? linked[0]!;
    add({ id: 'question/' + id, kind: 'question', title: count === 1 ? t('Rückfrage offen') : t('{0} offene Rückfragen', count),
      ...because('In der aktuellen Absprache fehlt eine Antwort.'),
      next: t('Prüfe die Frage im Kartenverlauf. Ein anderer beteiligter Agent kann sie dort beantworten.'),
      target: target.id, cards: linked });
  }
  for (const group of overview?.groups ?? []) {
    const linked = sets.get(group.groupId);
    if (!linked || linked.length !== group.cardIds.length || linked.some(c => covered.has(c.id)
      || !group.cardIds.includes(c.id) || group.expectedCards[c.id] !== c.revision)) continue;
    const aligned = linked.every(c => {
      const run = group.runs.find(r => r.cardId === c.id);
      if (!run) return false;
      if (c.memberRun) return c.memberRun.runId === run.runId && (run.state === 'running' || run.state === 'uncertain');
      return !c.runningSince || run.state === 'running';
    });
    if (!aligned) continue;
    const signal = problem(group, linked, language);
    if (signal) add(signal);
  }
  // An explicit change request may span different agreements. Preserve their independent evidence.
  if (overview?.workAreas) for (const list of overview.workAreas.lists) {
    const issue = areaConflict(list, board, language, overview.canManage && overview.workAreas.canManage);
    if (issue) signals.push({ ...issue, cause: issue.reason, id: 'area/' + list.area, kind: 'area' });
  }
  for (const matches of byTitle.values()) {
    if (matches.length < 2 || matches.some(c => covered.has(c.id) || c.coordination)) continue;
    const ids = new Set(matches.map(c => c.id));
    if (matches.some(c => c.runGate?.dependencies.some(d => ids.has(d.prerequisiteCardId)))) continue;
    add({ id: 'duplicate/' + [...ids].sort().join('/'), kind: 'duplicate', title: t('Mögliche Doppelarbeit'),
      ...because('Diese offenen Karten haben denselben Titel. Ihre Aufträge können sich unterscheiden.'),
      next: matches.some(occupied) ? t('Mindestens eine Karte ist belegt. Vergleiche die Aufträge vor einem weiteren Start.')
        : t('Vergleiche beide Aufträge, bevor du Agenten startest.'), target: matches[0]!.id, cards: matches });
  }
  for (const proposal of overview?.proposals ?? []) {
    if (proposal.source !== 'evidence') continue;
    const pair = proposal.cardIds.map(id => cards.get(id)).filter((c): c is Card => !!c);
    if (pair.length < 2 || pair.length !== proposal.cardIds.length || pair.some(c => covered.has(c.id)
      || c.coordination || proposal.expectedCards[c.id] !== c.revision)) continue;
    const busy = pair.some(occupied);
    add({ id: 'relation/' + proposal.cardIds.slice().sort().join('/'), kind: 'related',
      title: busy ? t('Zusammenhang während der Arbeit') : t('Absprache vorgeschlagen'),
      reason: t.message(proposal.reason), cause: proposal.reason, next: busy ? t('Prüfe die Aufträge. Eine neue Absprache ist nach dem Lauf möglich.')
        : overview?.canManage ? t('Prüfe die gemeinsame Absprache vor dem ersten Start.') : t('Ein Projekt-Admin kann die Absprache bestätigen.'),
      target: pair[0]!.id, cards: pair, proposal: !busy && overview?.canManage ? proposal : undefined });
  }
  // A later adoption can affect a prerequisite that is already in Done.
  const visible = active.length === board.cards.length ? cards : new Map(board.cards.map(c => [c.id, c]));
  for (const child of active) {
    const gate = child.runGate;
    if (!gate || occupied(child)) continue;
    // Routine suggestions and sibling cards can share a prerequisite. Neither resolves this child's blocker.
    const blocked = gate.dependencies.find(d => d.status === 'blocked' && d.detail !== TEAM_RUN_WAITING.active
      && d.detail !== TEAM_RUN_WAITING.missing && (needsOverlapReview(d) || needsFreshResult(d) ? visible : cards).has(d.prerequisiteCardId));
    if (blocked) {
      const source = visible.get(blocked.prerequisiteCardId)!;
      const cause = teamWaitDetail(blocked, 'manager');
      add({ id: 'blocked/' + child.id, kind: 'blocked', title: t('Voraussetzung offen'), reason: t.message(cause), cause,
        next: needsFreshResult(blocked) ? t.message('Lass eine andere Person die QA „Funktion“ auf der Vorgängerkarte neu bestätigen. Danach wählt der Owner auf der Folgekarte „Aktuellen Stand prüfen“.')
          : t('Prüfe zuerst die Vorgängerkarte.'), target: source.id, cards: [source, child] });
    } else if (!covered.has(child.id) && gate.canStart && child.coordination && gate.dependencies.length === 1) {
      const previous = gate.dependencies[0]!;
      const source = cards.get(previous.prerequisiteCardId);
      const group = overview?.groups.find(g => g.groupId === child.coordination?.id);
      if (!source || covered.has(source.id) || source.coordination?.id !== child.coordination.id
        || !group || group.state !== 'waiting' || group.stale || group.locked || occupied(source)
        || board.projectPauseState !== 'active' || board.queueState === 'running'
        || group.expectedCards[source.id] !== source.revision || group.expectedCards[child.id] !== child.revision
        || !previous.runId || !group.runs.some(r => r.cardId === source.id && r.runId === previous.runId && r.state === 'finished')
        || !group.runs.some(r => r.cardId === child.id && r.state === 'waiting')) continue;
      add({ id: 'handoff/' + child.id, kind: 'handoff', title: t('Vorgängerlauf bestätigt'),
        reason: t.message(previous.detail), cause: previous.detail, next: t('Prüfe die Übergabe auf der Folgekarte und ob bereits ein Folgestart vorgemerkt ist.'),
        target: child.id, cards: [source, child], group });
    }
  }
  return signals.sort((a, b) => priority[a.kind] - priority[b.kind] || Number(b.cards.some(occupied)) - Number(a.cards.some(occupied)));
}

// Do not fetch a manager report per board heartbeat. Invalidate on a changed plan, question or run.
export function managerReportKey(board: CollaborativeTeamBoard) {
  return JSON.stringify([board.projectPauseState, board.queueState, board.truncated,
    board.cards.map(c => [c.id, c.revision, c.completedAt, c.coordination, c.memberRun?.runId,
      c.memberRun?.state, c.memberRun?.stopRequestedAt, c.runningSince]),
    board.recentMemberRuns?.map(r => [r.runId, r.state])]);
}
