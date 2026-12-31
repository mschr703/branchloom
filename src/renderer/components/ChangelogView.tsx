import { useWorkspaceText } from '../workspace-language';
import { useUiLanguage } from '../ui-language';
import { viewName } from '../project-views';
import { AgentIdentity } from './AgentIdentity';
import { useEffect, useRef, useState } from 'react';
import { AgentCaption } from './AgentCaption';
import { Activity, ArrowUpFromLine, ArrowUpRight, CheckCircle2, Clipboard, Flag, GitCommitHorizontal, GitMerge, Monitor, RefreshCw, SlidersHorizontal, SquareCheck } from 'lucide-react';
import { cardLabel, fullTime, shortTime, type HistoryDetail } from '../changelog-layout';
import { ChangelogLanes } from './ChangelogLanes';
import { ChangelogCommits } from './ChangelogCommits';
import { ChangelogReversals } from './ChangelogReversals';
import { ChangelogInspector } from './ChangelogInspector';
import type { ChangelogCommit, ChangelogPeriod, ChangelogScope, ChangelogSource, ProjectChangelog } from '../../shared/changelog';
import type { IntegrationItem } from '../../shared/integration-queue';
import { changelogDigest, confirmedState, type ChangelogEventFilter, type DigestEntry, type HistoryMilestone } from '../changelog-digest';
import { changelogCardStories } from '../changelog-card-stories';
import { ProjectStaticPreviewPanel } from './ProjectStaticPreviewPanel';
import { IntegrationResultFolder } from './IntegrationResultFolder';
import { languageLocale } from '../language';
import { historyIn, useHistoryText, type HistoryText } from './history-phrases-language';
import '../integration-queue.css';
import './changelog.css';

const milestoneText = {
  de: ['Meilenstein', 'Die gespeicherten Meilensteine konnten nicht geladen werden.', 'Zuletzt gespeicherte Meilensteine'],
  en: ['Milestone', 'Saved milestones could not be loaded.', 'Most recently saved milestones'],
  fr: ['Jalon', 'Impossible de charger les jalons enregistrés.', 'Derniers jalons enregistrés'],
  'zh-CN': ['里程碑', '无法加载已保存的里程碑。', '最近保存的里程碑'],
  ru: ['Веха', 'Не удалось загрузить сохранённые вехи.', 'Последние сохранённые вехи'],
} as const;

const german = historyIn('de');
const medium = { dateStyle: 'medium', timeStyle: 'short' } as const;

function quietMinutesSince(checkedAt: string, lastOutputAt: string): number | null {
  const checked = Date.parse(checkedAt);
  const output = Date.parse(lastOutputAt);
  return Number.isFinite(checked) && Number.isFinite(output) && checked >= output ? Math.floor((checked - output) / 60_000) : null;
}

function markdownText(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replace(/[\\*_[\]`~]/g, (character) => '\\' + character);
}

function sourceName(source: ChangelogSource, t: HistoryText = german): string {
  return source.kind === 'project-head' ? t('Projekt-HEAD') : `${source.cardTitle || source.cardId || t('Karte')} · ${source.branch || t('Branch unbekannt')}`;
}

type CardWork = { id: string; title: string; commits: ChangelogCommit[] };

/** Only verified source membership is used here; no commit subject is interpreted as a test result. */
export function changelogOverview(changelog: ProjectChangelog): { head: ChangelogCommit[]; worktreeOnly: ChangelogCommit[]; cards: CardWork[] } {
  const head = changelog.commits.filter((commit) => changelog.scope === 'head' || commit.sources?.some((source) => source.kind === 'project-head'));
  const worktreeOnly = changelog.scope === 'saved-worktrees'
    ? changelog.commits.filter((commit) => commit.sources?.some((source) => source.kind === 'card-worktree') && !commit.sources?.some((source) => source.kind === 'project-head')) : [];
  const byCard = new Map<string, CardWork>();
  for (const commit of worktreeOnly) {
    for (const source of commit.sources ?? []) {
      if (source.kind !== 'card-worktree' || !source.cardId) continue;
      const card = byCard.get(source.cardId) ?? { id: source.cardId, title: source.cardTitle || source.cardId, commits: [] };
      card.commits.push(commit);
      byCard.set(source.cardId, card);
    }
  }
  return { head, worktreeOnly, cards: [...byCard.values()] };
}

const qaStatus = { passed: 'Bestanden', failed: 'Mit Fehlern', error: 'Prüffehler' } as const;
const checkoutStatus = { clean: 'sauberer Checkout', dirty: 'Checkout mit Änderungen', changed: 'HEAD während QA geändert', unavailable: 'Gitstand nicht prüfbar', 'not-recorded': 'Gitstand nicht erfasst' } as const;

function integrationStatus(value: ProjectChangelog['integrationReceipts'][number], t: HistoryText = german): string {
  return value.headPresence === 'present' ? t('Im aktuellen Projekt-HEAD nachweisbar')
    : value.headPresence === 'missing' ? t('Nicht mehr im aktuellen Projekt-HEAD') : t('Aktueller Git-Stand nicht prüfbar');
}

function integrationTest(value: ProjectChangelog['integrationReceipts'][number], t: HistoryText = german): string {
  if (!value.test) return t('Kein gespeicherter Integrationstest');
  if (!value.test.matchesSnapshot) return t('Testbeleg für anderen Stand ({0})', value.test.scriptName);
  return `${value.test.scriptName}: ${value.test.state}${value.test.exitCode === null ? '' : `, ${t('Exit {0}', value.test.exitCode)}`}`;
}

function runStatus(run: ProjectChangelog['agentRuns'][number], t: HistoryText = german): string {
  if (run.state === 'running') return t('läuft');
  if (run.state === 'stopped') return t('gestoppt');
  if (run.state === 'exited' && run.exitCode === 0) return t('mit Exit 0 beendet');
  if (run.state === 'failed' || run.exitCode !== null && run.exitCode !== 0) return t('fehlgeschlagen') + (run.exitCode === null ? '' : ` (${t('Exit {0}', run.exitCode)})`);
  return t('Ergebnis ungeklärt');
}

function cardEventStatus(event: NonNullable<ProjectChangelog['cardEvents']>[number], t: HistoryText = german, passage = event.passage): string {
  // A new card has no earlier column, so its confirmed state names the same column twice.
  const from = event.fromColumnName ?? t('unbekannt'), to = event.toColumnName ?? t('unbekannt');
  return event.kind === 'completed' ? t('als abgeschlossen markiert')
    : event.kind === 'reopened' ? t('wieder geöffnet')
      : (passage && from === to ? t('in „{0}“ angelegt', to) : t('von „{0}“ nach „{1}“ verschoben', from, to))
        + (passage ? ` · ${t.message(confirmedState(passage).replace(/^ · /, ''))}` : '');
}

function resultHasLimitedCardSources(result: ProjectChangelog): boolean {
  return result.agentRunTotal > result.agentRuns.length || result.qaTotal > result.qaObservations.length
    || result.integrationTotal > result.integrationReceipts.length
    || result.reviewTotal > result.reviewActivity.reduce((sum, item) => sum + item.count, 0)
    || (result.cardEventTotal ?? 0) > (result.cardEvents?.length ?? 0)
    || result.moreAvailable || result.issues.length > 0;
}

export function changelogMarkdown(changelog: ProjectChangelog, t: HistoryText = german): string {
  const period = changelog.period === 'day' ? t('Letzte 24 Stunden') : t('Letzte 7 Tage');
  const overview = changelogOverview(changelog);
  const stories = changelogCardStories(changelog);
  const digest = changelogDigest(changelog, 1_000);
  const lines = [
    `# Changelog · ${period}`,
    '',
    t('Zeitraum: {0} bis {1}', changelog.since, changelog.until),
    t('Quelle: Git-Historie bis HEAD {0}{1}', changelog.head ?? t('nicht vorhanden'), changelog.scope === 'saved-worktrees' ? t('; dazu {0} verifizierte gespeicherte Karten-Worktrees', changelog.checkedWorktrees) : ''),
    '',
    '## ' + t('Überblick'),
    t('- {0} sichtbare Commits im Projekt-HEAD{1}.', overview.head.length, changelog.moreAvailable ? ` (${t('begrenzt')})` : ''),
    ...(changelog.scope === 'saved-worktrees' ? [t('- {0} sichtbare Commits nur in geprüften Karten-Worktrees ({1} Karten).', overview.worktreeOnly.length, overview.cards.length)] : []),
    t('- {0} gespeicherte lokale Browser-QA-Berichte und {1} Diff-Review-Kommentare im Zeitraum; keine Commit-Freigaben.', changelog.qaTotal, changelog.reviewTotal),
    t('- {0} gespeicherte Agentenläufe im Zeitraum oder aktuell laufend; ein beendeter Lauf ist keine Lieferung.', changelog.agentRunTotal),
    t('- {0} gespeicherte strukturierte Codex-Ereignisse im Zeitraum; gemeldete Befehle und Dateiänderungen sind kein geprüfter Gitstand.', changelog.codexEventTotal ?? 0),
    t('- {0} gespeicherte Kartenwechsel oder Abschlussereignisse im Zeitraum; ein Agenten-Exit ist kein Kartenabschluss.', changelog.cardEventTotal ?? 0),
    '',
    '## ' + t('Arbeit nach Karte'),
    ...(stories.length ? stories.map((story) => {
      const evidence = [
        story.integration ? t('Übernahme: {0}', integrationStatus(story.integration, t)) : null,
        story.cardEvent ? t('Karte {0} am {1}', cardEventStatus(story.cardEvent, t, story.cardEvent.passage && markdownText(story.cardEvent.passage)), story.cardEvent.occurredAt) : null,
        story.run ? t('Agent {0}: {1} (Sitzung {2})', markdownText(story.run.agentName), runStatus(story.run, t), markdownText(story.run.id)) : null,
        story.qa ? t('Browser-QA: {0} (Bericht {1}, nicht an Commit gebunden)', t(qaStatus[story.qa.status]), markdownText(story.qa.id)) : null,
        story.review ? t('{0} {0|Diff-Kommentar|Diff-Kommentare}, keine Freigabe', story.review.count) : null,
        story.worktreeCommits.length ? t('{0} {0|Commit|Commits} nur in geprüftem Karten-Worktree', story.worktreeCommits.length) : null,
      ].filter(Boolean).join('; ');
      return `- ${markdownText(story.title)} (${markdownText(story.cardId)}): ${evidence}.`;
    }) : [t('Keine kartengebundenen Belege in diesem Zeitraum. Git-HEAD-Commits ohne gespeicherte Kartenzuordnung stehen in Git-Details.')]),
    ...(resultHasLimitedCardSources(changelog) ? [t('Die Kartenübersicht enthält alle geladenen Quellen; weitere Belege liegen außerhalb der begrenzten Abfrage.')] : []),
    '',
    '## ' + t('Karten-Übernahmen'),
    ...(changelog.integrationReceipts.length ? changelog.integrationReceipts.map((receipt) =>
      t('- {0} ({1}): {2}, Ziel {3}, Ergebnis {4}, {5} am {6}. Diff: {7}; Test: {8}.', markdownText(receipt.cardTitle), markdownText(receipt.cardId), integrationStatus(receipt, t), markdownText(receipt.targetBranch), receipt.integratedHead ?? t('unbekannt'), receipt.approvalMode ?? t('Modus nicht gespeichert'), receipt.integratedAt, receipt.review?.matchesSnapshot ? t('für diesen Stand geprüft am {0}', receipt.review.reviewedAt) : receipt.review ? t('anderer Stand') : receipt.reviewMode === 'queue-unattended' ? t('ohne einzelne Prüfung, so eingestellt') : t('kein Beleg'), markdownText(integrationTest(receipt, t))))
      : [t('Keine gespeicherte Karten-Übernahme in diesem Zeitraum.')]),
    ...(changelog.integrationTotal > changelog.integrationReceipts.length ? [t('{0} weitere Übernahmebelege sind nicht einzeln aufgeführt.', changelog.integrationTotal - changelog.integrationReceipts.length)] : []),
    '',
    '## ' + t('Zeitlicher Verlauf'),
    ...(digest.days.length ? digest.days.flatMap((day) => [
      `### ${t.date(day.entries[0]!.at, { dateStyle: 'full' })}`,
      ...day.entries.map((entry) => `- ${markdownText(entry.at)} · ${eventKindLabel(entry.kind, t)} · ${markdownText(entry.push ? t.message(entry.title) : entry.title)} — ${markdownText(eventDetail(entry, t))} (${markdownText(t.message(entry.source))}${entry.authorName ? t('; Git-Autor: {0}', markdownText(entry.authorName)) : ''})`),
    ]) : [t('Keine Änderungen oder lokalen Prüfspuren in den gewählten Quellen.')]),
    ...(digest.hidden ? [t('{0} weitere Einträge nicht einzeln aufgeführt.', digest.hidden)] : []),
    '',
    '## ' + t('Git-Details'),
  ];
  if (changelog.state === 'no-repository') lines.push(t('Der Projektordner ist kein Git-Repository.'));
  else if (changelog.state === 'no-commits') lines.push(t('Dieses Git-Repository hat noch keinen Commit.'));
  else if (!changelog.commits.length) lines.push(changelog.scope === 'head' ? t('In diesem Zeitraum ist kein Commit in HEAD erreichbar.') : t('In diesem Zeitraum wurde in den geprüften Quellen kein Commit gefunden.'));
  else for (const commit of changelog.commits) {
    lines.push(`- ${markdownText(commit.subject)} (${commit.hash}, ${commit.committedAt})${commit.authorName ? ` · ${t('Git-Autor: {0}', markdownText(commit.authorName))}` : ''}`);
    if (changelog.scope === 'saved-worktrees') lines.push(`  ${t('Quellen: {0}', (commit.sources ?? []).map((source) => markdownText(sourceName(source, t))).join('; '))}`);
  }
  if (changelog.moreAvailable) lines.push('', t('Weitere Commits sind vorhanden; die Ansicht zeigt höchstens 100.'));
  if (changelog.scope === 'saved-worktrees' && changelog.issues.length) {
    lines.push('', t('Unvollständige Quellen:'));
    for (const issue of changelog.issues) lines.push(`- ${markdownText(issue.cardTitle || issue.cardId || t('Weitere Karten-Worktrees'))}: ${markdownText(t.message(issue.reason))}`);
  }
  if (changelog.qaObservations.length) {
    lines.push('', '## ' + t('Lokale Browser-QA'));
    for (const report of changelog.qaObservations) lines.push(t('- {0}: {1} ({2}, Bericht {3}); {4}{5}.', markdownText(report.cardTitle), t(qaStatus[report.status]), report.endedAt, report.id, t(checkoutStatus[report.checkoutState]), report.checkoutHead ? ` ${report.checkoutHead}` : ''));
    if (changelog.qaTotal > changelog.qaObservations.length) lines.push(t('- {0} weitere Berichte nicht aufgeführt.', changelog.qaTotal - changelog.qaObservations.length));
  }
  if (changelog.reviewActivity.length) {
    lines.push('', '## ' + t('Diff-Review-Aktivität'));
    for (const item of changelog.reviewActivity) lines.push(`- ${markdownText(item.cardTitle)}: ${t('{0} {0|Kommentar|Kommentare} (zuletzt {1}).', item.count, item.lastAt)}`);
    if (changelog.reviewTotal > changelog.reviewActivity.reduce((sum, item) => sum + item.count, 0)) lines.push(t('- Weitere Kommentare auf anderen Karten nicht aufgeführt.'));
  }
  if (changelog.agentRuns.length) {
    lines.push('', '## ' + t('Agentenläufe'));
    for (const run of changelog.agentRuns) lines.push(t('- {0}: {1}, {2}{3}, {4}; Start {5}{6}; Sitzung {7}.', markdownText(run.cardTitle), markdownText(run.agentName), run.state, run.exitCode === null ? '' : `, ${t('Exit {0}', run.exitCode)}`, run.origin, run.startedAt, run.endedAt ? t(', Ende {0}', run.endedAt) : '', run.id));
    if (changelog.agentRunTotal > changelog.agentRuns.length) lines.push(t('- {0} weitere Läufe nicht einzeln aufgeführt.', changelog.agentRunTotal - changelog.agentRuns.length));
  }
  lines.push('', t('QA beobachtet eine lokale Vorschau, deren ausgelieferter Code nicht an einen Commit gebunden ist. Diff-Kommentare sind keine Freigabe. Ein gespeicherter Integrations-Test-/Reviewbeleg gilt nur für die oben ausdrücklich als passend markierte Quell-/Ziel-/Kartenrevision.'));
  return lines.join('\n') + '\n';
}

function byLocalDay(commits: ChangelogCommit[], t: HistoryText): Array<{ day: string; commits: ChangelogCommit[] }> {
  const groups: Array<{ day: string; commits: ChangelogCommit[] }> = [];
  for (const commit of commits) {
    const day = new Date(commit.committedAt).toLocaleString(languageLocale(t.language), { dateStyle: 'full' });
    const last = groups.at(-1);
    if (last?.day === day) last.commits.push(commit);
    else groups.push({ day, commits: [commit] });
  }
  return groups;
}

type ActivityBucket = { start: number; end: number; label: string; count: number };

/** Count only timestamped sources already returned by the bounded changelog query. */
export function changelogActivityBuckets(result: ProjectChangelog, entries: DigestEntry[], t: HistoryText = german): ActivityBucket[] {
  const since = Date.parse(result.since);
  const until = Date.parse(result.until);
  const count = result.period === 'day' ? 8 : 7;
  if (!Number.isFinite(since) || !Number.isFinite(until) || until <= since) return [];
  const width = (until - since) / count;
  const buckets = Array.from({ length: count }, (_, index) => {
    const start = since + index * width;
    const end = index === count - 1 ? until + 1 : since + (index + 1) * width;
    const label = result.period === 'day'
      ? new Date(start).toLocaleString(languageLocale(t.language), { hour: '2-digit', minute: '2-digit' })
      : new Date(start).toLocaleString(languageLocale(t.language), { day: '2-digit', month: '2-digit' });
    return { start, end, label, count: 0 };
  });
  for (const entry of entries) {
    const at = Date.parse(entry.at);
    if (!Number.isFinite(at) || at < since || at > until) continue;
    const index = Math.min(count - 1, Math.floor((at - since) / width));
    buckets[index]!.count += 1;
  }
  return buckets;
}

function groupByLocalDay(entries: DigestEntry[], t: HistoryText): Array<{ day: string; entries: DigestEntry[] }> {
  const days: Array<{ day: string; entries: DigestEntry[] }> = [];
  for (const entry of entries) {
    const day = new Date(entry.at).toLocaleString(languageLocale(t.language), { dateStyle: 'full' });
    const last = days.at(-1);
    if (last?.day === day) last.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }
  return days;
}

function revealCommit(hash: string) {
  const target = document.getElementById(`commit-${hash}`);
  const details = target?.closest('details');
  if (details) details.open = true;
  target?.scrollIntoView({ block: 'center' });
}

/** The digest describes its sources in German. A Codex note follows the name of its agent. */
function eventCaption(caption: NonNullable<DigestEntry['agentCaption']>, t: HistoryText) {
  return { ...caption, after: ': ' + t.message(caption.after.replace(/^: /, '')) };
}

function eventDetail(entry: DigestEntry, t: HistoryText): string {
  if (entry.push?.mainUpdate?.commits.length) return entry.detail; // The subject of a commit.
  if (!entry.agentCaption) return t.message(entry.detail);
  const { before, identity, after } = eventCaption(entry.agentCaption, t);
  return before + identity.name + after;
}

function EventRow({ entry, result, onOpenCard, onOpenQaReport, onOpenSession, onDetail }: {
  entry: DigestEntry; result: ProjectChangelog; onDetail: (item: HistoryDetail) => void;
  onOpenCard?: (cardId: string) => void; onOpenQaReport?: (cardId: string, reportId: string) => void;
  onOpenSession?: (sessionId: string) => void;
}) {
  const t = useHistoryText();
  const commit = entry.commitHash && result.commits.find((item) => item.hash === entry.commitHash);
  const completed = entry.kind === 'card' && result.cardEvents?.some((event) => 'card:' + event.id === entry.id && event.kind === 'completed');
  const Icon = entry.kind === 'milestone' ? Flag : entry.push ? ArrowUpFromLine : commit ? GitCommitHorizontal : completed ? CheckCircle2
    : entry.kind === 'integration' ? GitMerge : entry.kind === 'qa' ? SquareCheck : Activity;
  const action = entry.push ? { label: t('Push ansehen'), open: () => onDetail({ kind: 'push', push: entry.push! }) }
    : commit ? { label: t('Commit ansehen'), open: () => onDetail({ kind: 'commit', commit }) }
    : entry.sessionId && onOpenSession ? { label: t('Sitzung öffnen'), open: () => onOpenSession(entry.sessionId!) }
    : entry.qaReportId && entry.cardId && onOpenQaReport ? { label: t('QA-Bericht öffnen'), open: () => onOpenQaReport(entry.cardId!, entry.qaReportId!) }
    : entry.cardId && onOpenCard ? { label: t('Karte öffnen'), open: () => onOpenCard(entry.cardId!) } : null;
  const explanation = entry.kind === 'milestone' ? entry.detail : [eventKindLabel(entry.kind, t), t.message(entry.source), eventDetail(entry, t), action?.label].filter(Boolean).join(' · ');
  const run = entry.kind === 'run' && result.agentRuns.find(({ id }) => id === entry.sessionId);
  const pusher = entry.push?.mainUpdate?.pushedBy;
  const caption = pusher ? <><AgentIdentity name={pusher.agentName} sessionId={pusher.sessionId} agentId={pusher.agentId} /> · {eventDetail(entry, t)}</>
    : completed ? t('Karte abgeschlossen')
    : run ? <><AgentIdentity agentId={run.agentId} sessionId={run.id} name={run.agentName} /> · {run.state === 'running' ? t('Lauf gestartet') : runStatus(run, t)}</>
      : entry.agentCaption ? <AgentCaption caption={eventCaption(entry.agentCaption, t)} />
        : entry.authorName || eventDetail(entry, t);
  const info = <>
    <Icon aria-hidden="true" size={16} className={completed ? 'cl-complete' : ''} />
    <span className="cl-event-copy"><strong>{entry.push ? t.message(entry.title) : entry.title}</strong>
      <small>{entry.cardId && <span>{cardLabel(entry.cardId)} · </span>}{caption}</small>
    </span>
    <time dateTime={entry.at} title={fullTime(entry.at, t.language)}>{shortTime(entry.at, t.language)}</time>
  </>;
  return <li className={'changelog-event-' + entry.kind} title={explanation}>
    {action ? <button className="cl-event-row changelog-event-source" type="button" onClick={action.open}>
      {info}<span className="sr-only">{action.label}</span>
    </button> : <div className="cl-event-row">{info}</div>}
  </li>;
}

function eventKindLabel(kind: DigestEntry['kind'], t: HistoryText = german): string {
  return kind === 'push' ? t('Git-Push') : kind === 'head' ? t('Projekt-HEAD') : kind === 'worktree' ? t('Karten-Branch') : kind === 'qa' ? t('Browser-QA')
    : kind === 'review' ? t('Diff-Review') : kind === 'run' ? t('Agentenlauf') : kind === 'codex' ? t('Codex-Ereignis')
      : kind === 'card' ? t('Karte') : kind === 'milestone' ? t('Meilenstein') : t('Karten-Übernahme');
}

function EvidenceTimeline({ result, onDetail, days, incomplete, selectedBucket, clearBucket, eventFilter, gitAuthor, agentName, onOpenCard, onOpenQaReport, onOpenSession }: {
  result: ProjectChangelog; onDetail: (item: HistoryDetail) => void; days: Array<{ day: string; entries: DigestEntry[] }>; incomplete: boolean;
  selectedBucket: ActivityBucket | null; clearBucket: () => void; eventFilter: ChangelogEventFilter; gitAuthor: string; agentName: string;
  onOpenCard?: (cardId: string) => void; onOpenQaReport?: (cardId: string, reportId: string) => void; onOpenSession?: (sessionId: string) => void;
}) {
  const t = useHistoryText();
  // This filter groups names. Only attach profile metadata when all matching runs share one known ID.
  const matchingIds = new Set(result.agentRuns.filter((run) => run.agentName === agentName).map((run) => run.agentId));
  const filteredId = matchingIds.size === 1 ? [...matchingIds][0] : null;
  return <section className="cl-events" aria-label={t('Zeitlicher Projektüberblick')}>
    <header><h3>{t('Ereignisse')}</h3>{selectedBucket ? <button className="changelog-clear-period" type="button" onClick={clearBucket}>{t('Zeitfilter entfernen')}</button> : <small title={result.period === 'day' ? t('Die letzten 24 Stunden') : t('Die letzten sieben Tage')}>{t('Stand {0}', shortTime(result.checkedAt, t.language))}</small>}</header>
    {gitAuthor ? <p className="changelog-filter-note">{t('Git-Autor: {0}. Andere Ereignisse haben keine belegte Personenzuordnung.', gitAuthor)}</p> : null}
    {agentName ? <p className="changelog-filter-note">{t('Profil')} · {filteredId ? <AgentIdentity name={agentName} agentId={filteredId} /> : agentName}</p> : null}
    {days.length ? <ol className="changelog-timeline">{days.map((day) => <li key={day.day}>
      <h4>{day.day}</h4>
      <ol>{day.entries.map((entry) => <EventRow key={entry.id} entry={entry} result={result} onDetail={onDetail}
        onOpenCard={onOpenCard} onOpenSession={onOpenSession} onOpenQaReport={onOpenQaReport} />)}</ol>
    </li>)}</ol> : <p className="cl-empty">{selectedBucket ? t('Keine Ereignisse in diesem Zeitabschnitt.')
      : eventFilter !== 'all' || agentName || gitAuthor ? t('Keine passenden Ereignisse.') : t('Keine Ereignisse im Zeitraum.')}</p>}

    {incomplete ? <p className="changelog-limit">{t('Weitere Sitzungen, QA- oder Review-Einträge liegen außerhalb der begrenzten Detailabfrage; auch Karten- oder Codex-Ereignisse können fehlen.')}</p> : null}
  </section>;
}

export function ChangelogReport({ result, preview, integrationItems = null, integrationError = '', cardTitles = [], onOpenCard, onOpenQaReport, onOpenSession, onRefresh, eventFilter = 'all', gitAuthor = '', agentName = '', milestones, cardId }: { result: ProjectChangelog;
  milestones?: HistoryMilestone[]; cardId?: string;
  onRefresh?: () => void;
  preview?: React.ReactNode;
  integrationItems?: IntegrationItem[] | null; integrationError?: string; cardTitles?: Array<{ id: string; title: string }>;
  onOpenCard?: (cardId: string) => void; onOpenQaReport?: (cardId: string, reportId: string) => void; onOpenSession?: (sessionId: string) => void;
  eventFilter?: ChangelogEventFilter; gitAuthor?: string; agentName?: string }) {
  const t = useHistoryText();
  const [detail, setDetail] = useState<HistoryDetail | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [selectedBucket, setSelectedBucket] = useState<number | null>(null);
  useEffect(() => { setSelectedBucket(null); }, [result.period, result.scope, eventFilter, gitAuthor, agentName, cardId]);
  const overview = changelogOverview(result);
  const stories = changelogCardStories(result);
  const digest = changelogDigest(result, 1_000, { kind: eventFilter, gitAuthor, agentName, milestones, cardId,
    milestoneLabel: milestoneText[useUiLanguage()][0] });
  const availableEntries = digest.days.flatMap((day) => day.entries);
  const buckets = changelogActivityBuckets(result, availableEntries, t);
  const selected = selectedBucket === null ? availableEntries : availableEntries.filter((entry) => {
    const bucket = buckets[selectedBucket];
    const at = Date.parse(entry.at);
    return bucket && Number.isFinite(at) && at >= bucket.start && at < bucket.end;
  });
  const timeline = groupByLocalDay(showAll ? selected : selected.slice(0, 7), t);
  const hidden = showAll ? 0 : Math.max(0, selected.length - 7);
  const latestHead = [...overview.head].sort((a, b) => Date.parse(b.committedAt) - Date.parse(a.committedAt))[0];
  const latestIntegration = [...result.integrationReceipts].sort((a, b) => Date.parse(b.integratedAt) - Date.parse(a.integratedAt))[0];
  const openIntegrations = integrationItems?.filter((item) => item.state !== 'integrated') ?? [];
  const nextIntegration = openIntegrations[0];
  const worktreeDraft = result.scope === 'saved-worktrees' ? stories.find((story) => story.worktreeCommits.length > 0 && story.integration?.headPresence !== 'present') : undefined;
  const nextTitle = nextIntegration ? cardTitles.find((card) => card.id === nextIntegration.cardId)?.title ?? t('Karte') : worktreeDraft?.title;
  const runningRuns = result.agentRuns.filter((run) => run.state === 'running');
  const headCount = overview.head.length;
  return <div className="changelog-report">
    {result.issues.length ? <div className="changelog-issues" role="status"><strong>{t('Quellen nur teilweise verfügbar')}</strong><ul>{result.issues.map((issue, index) => <li key={`${issue.cardId ?? 'all'}:${index}`}><span>{issue.cardTitle || issue.cardId || t('Weitere Karten-Worktrees')}:</span> {t.message(issue.reason)}</li>)}</ul></div> : null}
    {!cardId && <><ChangelogLanes result={result} agentName={agentName} gitAuthor={gitAuthor} onDetail={setDetail} />
    <div className="cl-disclosures">
      {!agentName && !gitAuthor && (eventFilter === 'all' || eventFilter === 'code' || eventFilter === 'run') &&
        <ChangelogReversals report={result} onOpenCommit={commit => setDetail({ kind: 'commit', commit })}
          onOpenCard={onOpenCard} onOpenSession={onOpenSession} onRefresh={onRefresh} />}
      {preview}
      <details className="changelog-archive">
        <summary>{t('Ergebnisse & Prüfungen')}{openIntegrations.length > 0 && <span> · {t('{0} offen', openIntegrations.length)}</span>}</summary>
    <div className="changelog-source"><span>{t('Erfasst:')} <time dateTime={result.checkedAt}>{t.date(result.checkedAt, medium)}</time></span><span>Git HEAD: <code>{result.head?.slice(0, 12) ?? t('nicht vorhanden')}</code></span>{result.moreAvailable ? <span>{t('Git-Historie begrenzt')}</span> : null}</div>
    <div className="changelog-dashboard">
      <section className="changelog-current" aria-label={t('Aktueller Projektstand')}><span className="changelog-kicker">{t('Gemeinsamer Projektstand')}</span>
        <h3>{result.head ? <code title={result.head}>{result.head.slice(0, 12)}</code> : t('Noch kein Git-Commit')}</h3>
        <p>{latestHead ? <><strong>{latestHead.subject}</strong><span>{t('Letzter sichtbarer Commit im Projekt-HEAD')} · <time dateTime={latestHead.committedAt}>{t.date(latestHead.committedAt, medium)}</time></span></> : result.head ? t('Im gewählten Zeitraum liegt kein neuer Commit im Projekt-HEAD.') : result.state === 'no-repository' ? t('Der Projektordner ist kein Git-Repository.') : t('Noch kein gemeinsamer Git-Stand vorhanden.')}</p>
        <div className="changelog-result-rows">
          <div className="changelog-result-row"><span>{t('Jüngste Übernahme im Zeitraum')}</span>{latestIntegration ? <div><strong>{cardLabel(latestIntegration.cardId)} · {latestIntegration.cardTitle}</strong><small>{integrationStatus(latestIntegration, t)} · <time dateTime={latestIntegration.integratedAt}>{t.date(latestIntegration.integratedAt, medium)}</time></small>{onOpenCard ? <button type="button" className="changelog-event-source" onClick={() => onOpenCard(latestIntegration.cardId)}>{t('Karte ansehen')} <ArrowUpRight size={13} aria-hidden="true" /></button> : null}</div> : <p>{t('Keine gespeicherte Übernahme im gewählten Zeitraum.')}</p>}</div>
          <div className="changelog-result-row"><span>{t('Nächste Prüfung')}</span>{nextIntegration ? <div><strong>{cardLabel(nextIntegration.cardId)} · {nextTitle}</strong><small>{nextIntegration.state === 'ready' ? t('Integrations-Diff und Freigabe prüfen') : nextIntegration.state === 'blocked' ? nextIntegration.reason && t.message(nextIntegration.reason) || t('Integration blockiert') : nextIntegration.state === 'integrating' ? t('Git-Ausgang wird geprüft') : t('Für Integration vorgemerkt')} · {t('{0} {0|offener Integrationsschritt|offene Integrationsschritte}', openIntegrations.length)}</small>{onOpenCard ? <button type="button" className="changelog-event-source" onClick={() => onOpenCard(nextIntegration.cardId)}>{t('Karte prüfen')} <ArrowUpRight size={13} aria-hidden="true" /></button> : null}</div>
            : worktreeDraft ? <div><strong>{cardLabel(worktreeDraft.cardId)} · {nextTitle}</strong><small>{t('{0} {0|Commit|Commits} nur im geprüften Karten-Worktree; keine Übernahme in den Projekt-HEAD belegt.', worktreeDraft.worktreeCommits.length)}</small>{onOpenCard ? <button type="button" className="changelog-event-source" onClick={() => onOpenCard(worktreeDraft.cardId)}>{t('Karte prüfen')} <ArrowUpRight size={13} aria-hidden="true" /></button> : null}</div>
              : integrationError ? <p role="status">{t('Integrationsstand nicht abrufbar: {0}', t.message(integrationError))}</p>
                : integrationItems === null ? <p>{t('Integrationsstand wird gelesen…')}</p>
                  : <p>{t('Keine offene Integration vorgemerkt{0}', result.scope === 'head' ? t('; Karten-Worktrees lassen sich oben unter „Quellen“ einblenden.') : '.')}</p>}</div>
        </div>
        <p className="changelog-current-foot">{t('{0} {0|Commit|Commits} im Projekt-HEAD im gewählten Zeitraum · Übernahmen und offene Integrationen stammen aus getrennten gespeicherten Belegen.', headCount)}</p>
      </section>
      <section className="changelog-activity-chart" aria-label={t('Geladene belegte Ereignisse im Zeitraum')}><div className="changelog-chart-head"><h3>{t('Geladene Aktivität')}</h3><small>{result.period === 'day' ? t('je 3 Stunden') : t('je 24 Stunden')} · {t('kein Fortschrittswert')}</small></div>
        {buckets.length ? <div className="changelog-bars" role="group" aria-label={t('Zeitabschnitt für Verlauf wählen')}>{buckets.map((bucket, index) => {
          const max = Math.max(1, ...buckets.map((item) => item.count));
          return <button type="button" className="changelog-bar" key={bucket.start} aria-pressed={selectedBucket === index} aria-label={t('{0}: {1} {1|geladenes belegtes Ereignis|geladene belegte Ereignisse}. Verlauf auf diesen Abschnitt filtern', bucket.label, bucket.count)} title={t('{0}: {1} {1|geladenes belegtes Ereignis|geladene belegte Ereignisse}', bucket.label, bucket.count)} onClick={() => { setSelectedBucket(selectedBucket === index ? null : index); document.querySelector('.cl-events')?.scrollIntoView?.({ block: 'start' }); }}><span className="changelog-bar-count">{bucket.count || ''}</span><span className="changelog-bar-track"><span style={{ height: `${bucket.count ? Math.max(8, bucket.count / max * 100) : 0}%` }} /></span><span className="changelog-bar-label">{bucket.label}</span></button>;
        })}</div> : <p className="changelog-empty">{t('Zeitverlauf nicht verfügbar.')}</p>}
        <p>{t('Gezählt werden die hier geladenen, datierten Quellen. Fehlen Quellen oder sind sie begrenzt, ist auch diese Darstellung unvollständig.')}</p>
      </section>
    </div>
    <section className="changelog-project-results" aria-label={t('Projektweite Ergebnismappe')}>
      <h3>{t('Projektweite Ergebnismappe')}</h3>
      <p>{t('Übernommene Karten, offene Integrationen und frühere Versuche mit ihren gespeicherten Prüfbelegen. Die Mappe wird erst beim Öffnen neu gelesen.')}</p>
      <IntegrationResultFolder projectId={result.projectId} queueRevision={result.checkedAt} onOpenCard={onOpenCard} />
    </section>
    {runningRuns.length ? <section className="changelog-live" aria-label={t('Laufende Agentenläufe')}><div className="changelog-live-heading"><span className="changelog-live-dot" aria-hidden="true" /><h3>{t('Beim letzten Abruf laufend')}</h3><time dateTime={result.checkedAt}>{t.date(result.checkedAt, medium)}</time></div><ul>{runningRuns.slice(0, 4).map((run) => {
      const quietMinutes = run.lastOutputAt ? quietMinutesSince(result.checkedAt, run.lastOutputAt) : null;
      return <li key={run.id}><span><strong><AgentIdentity agentId={run.agentId} sessionId={run.id} name={run.agentName} /></strong> · {cardLabel(run.cardId)} · {run.cardTitle}<small>{t('Gestartet')} <time dateTime={run.startedAt}>{t.date(run.startedAt, medium)}</time> · {run.origin === 'queue' ? t('Projekt-Queue') : run.origin === 'workflow' ? t('Workflow') : t('Direkter Lauf')}</small><small>{run.lastOutputAt ? <>{quietMinutes !== null && quietMinutes >= 5 ? `${t('Seit {0} Min. keine neue Ausgabe', quietMinutes)} · ` : ''}{t('Letzte Ausgabe')}: <time dateTime={run.lastOutputAt}>{t.date(run.lastOutputAt, medium)}</time></> : t('Letzter Ausgabezeitpunkt nicht gespeichert.')} {t('Der Prozessstatus allein belegt keinen Kartenabschluss.')}</small></span><span className="changelog-live-actions">{onOpenCard ? <button type="button" className="changelog-event-source" onClick={() => onOpenCard(run.cardId)}>{t('Karte öffnen')} <ArrowUpRight size={13} aria-hidden="true" /></button> : null}{onOpenSession ? <button type="button" className="changelog-event-source" onClick={() => onOpenSession(run.id)}>{t('Sitzung öffnen')} <ArrowUpRight size={13} aria-hidden="true" /></button> : null}</span></li>;
    })}</ul>{runningRuns.length > 4 ? <p>{t('{0} weitere laufende Läufe in Aktivität.', runningRuns.length - 4)}</p> : null}</section> : null}
    <section id="project-results" className="changelog-card-stories" aria-label={t('Ergebnisse nach Karte')}><header><h3>{t('Ergebnisse nach Karte')}</h3><p>{t('Alle geladenen Kartenbelege im gewählten Zeitraum, nach Karten-ID zusammengeführt. Ein Agentenlauf, QA-Bericht oder Diff-Kommentar belegt für sich keine übernommene Änderung.')}</p></header>
      {stories.length ? <ol>{stories.map((story) => <li key={story.cardId}>
        <div className="changelog-story-heading"><button type="button" className="changelog-source-link" disabled={!onOpenCard} onClick={() => onOpenCard?.(story.cardId)}>{cardLabel(story.cardId)} · {story.title}<ArrowUpRight size={14} aria-hidden="true" /></button><time dateTime={story.lastAt}>{t.date(story.lastAt, medium)}</time></div>
        <p className={`changelog-story-outcome${story.integration?.headPresence === 'present' ? ' is-present' : story.integration?.headPresence === 'missing' ? ' is-missing' : ''}`}>{story.integration ? <>{t('Übernahmebeleg: {0}', integrationStatus(story.integration, t))}</> : story.worktreeCommits.length ? `${t('Keine Übernahme belegt')} · ${t('Änderungen nur im geprüften Karten-Worktree')}` : t('Keine Kartenübernahme im gewählten Zeitraum belegt')}</p>
        <div className="changelog-story-evidence">
          {story.cardEvent ? <span><strong>{t('Karte')}</strong> {cardEventStatus(story.cardEvent, t)} · <time dateTime={story.cardEvent.occurredAt}>{t.date(story.cardEvent.occurredAt, medium)}</time></span> : null}
          {story.run ? <span><strong>{t('Agent')}</strong> <AgentIdentity agentId={story.run.agentId} sessionId={story.run.id} name={story.run.agentName} />: {runStatus(story.run, t)} <button type="button" disabled={!onOpenSession} onClick={() => onOpenSession?.(story.run!.id)}>{t('Sitzung öffnen')}</button></span> : null}
          {story.qa ? <span><strong>{t('Browser-QA')}</strong> {t(qaStatus[story.qa.status])} · {t('Vorschau ohne Commitbezug')} <button type="button" disabled={!onOpenQaReport} onClick={() => onOpenQaReport?.(story.cardId, story.qa!.id)}>{t('Bericht öffnen')}</button></span> : null}
          {story.review ? <span><strong>{t('Diff-Review')}</strong> {t('{0} {0|Kommentar|Kommentare} · keine Freigabe', story.review.count)}</span> : null}
          {story.worktreeCommits.length ? <span><strong>{t('Karten-Worktree')}</strong> {t('{0} {0|Commit|Commits} nur dort · nicht als Übernahme belegt', story.worktreeCommits.length)}</span> : null}
        </div>
        {story.runs.length > 1 || story.worktreeCommits.length ? <details className="changelog-story-details"><summary>{t('{0} ansehen', [
          story.runs.length > 1 ? t('{0} geladene Agentenläufe', story.runs.length) : null,
          story.worktreeCommits.length ? t('{0} {0|Karten-Worktree-Commit|Karten-Worktree-Commits}', story.worktreeCommits.length) : null,
        ].filter(Boolean).join(' · '))}</summary>
          {story.runs.length > 1 ? <div className="changelog-story-detail-group"><h4>{t('Agentenläufe')}</h4><ol>{story.runs.slice(0, 5).map((run) => <li key={run.id}><span><strong><AgentIdentity agentId={run.agentId} sessionId={run.id} name={run.agentName} /></strong> · {runStatus(run, t)}<small><time dateTime={run.endedAt ?? run.startedAt}>{t.date(run.endedAt ?? run.startedAt, medium)}</time> · {run.origin === 'queue' ? t('Projekt-Queue') : run.origin === 'workflow' ? t('Workflow') : t('Direkter Lauf')}</small></span>{onOpenSession ? <button type="button" className="changelog-event-source" onClick={() => onOpenSession(run.id)}>{t('Sitzung öffnen')} <ArrowUpRight size={13} aria-hidden="true" /></button> : null}</li>)}</ol>{story.runs.length > 5 ? <p>{t('{0} weitere geladene Läufe in Aktivität.', story.runs.length - 5)}</p> : null}</div> : null}
          {story.worktreeCommits.length ? <div className="changelog-story-detail-group"><h4>{t('Nur im geprüften Karten-Worktree')}</h4><ol>{story.worktreeCommits.slice(0, 5).map((commit) => <li key={commit.hash}><span><strong>{commit.subject}</strong><small><code>{commit.hash.slice(0, 12)}</code> · <time dateTime={commit.committedAt}>{t.date(commit.committedAt, medium)}</time></small></span><button type="button" className="changelog-event-source" onClick={() => revealCommit(commit.hash)}>{t('Git-Details öffnen')} <ArrowUpRight size={13} aria-hidden="true" /></button></li>)}</ol>{story.worktreeCommits.length > 5 ? <p>{t('{0} weitere geladene Commits in Git-Details.', story.worktreeCommits.length - 5)}</p> : null}</div> : null}
        </details> : null}
      </li>)}</ol> : <p className="changelog-empty">{t('Keine kartengebundenen Belege im Zeitraum. Git-HEAD-Commits ohne gespeicherte Kartenzuordnung stehen in Git-Details.')}</p>}
      {resultHasLimitedCardSources(result) ? <p className="changelog-limit">{t('Diese Übersicht zeigt alle geladenen Karten. Der Quellabruf ist begrenzt oder teilweise unvollständig; weitere Belege können in Aktivität oder den Einzelansichten liegen.')}</p> : null}
    </section>
    <details className="changelog-evidence-details"><summary>{t('Übernahmen, Prüfungen und Agentenläufe einzeln ansehen')}</summary>
    <section className="changelog-deliveries" aria-label={t('Karten-Übernahmen')}><header><h3>{t('Was übernommen wurde')}</h3><p>{t('Gespeicherte Branchloom-Übernahmen im Zeitraum. Der aktuelle Git-HEAD wird für jeden Beleg erneut geprüft.')}</p></header>
      {result.integrationReceipts.length ? <ol>{result.integrationReceipts.map((receipt) => <li key={`${receipt.cardId}:${receipt.integratedAt}`} className={receipt.headPresence === 'present' ? 'is-present' : 'is-uncertain'}>
        <div><button type="button" className="changelog-source-link" disabled={!onOpenCard} onClick={() => onOpenCard?.(receipt.cardId)}>{receipt.cardTitle}<ArrowUpRight size={14} aria-hidden="true" /></button><span className="changelog-integration-status">{integrationStatus(receipt, t)}</span></div>
        <p>{receipt.approvalMode === 'automatic' ? t('Automatisch nach Projektfreigabe') : receipt.approvalMode === 'manual' ? t('Manuell bestätigt') : t('Übernahmemodus nicht gespeichert')} · <time dateTime={receipt.integratedAt}>{t.date(receipt.integratedAt, medium)}</time> · <code title={receipt.integratedHead ?? undefined}>{receipt.integratedHead?.slice(0, 12) ?? t('Gitstand unbekannt')}</code></p>
        <small>Diff: {receipt.review?.matchesSnapshot ? t('für diesen Stand geprüft') : receipt.review ? t('Beleg für anderen Stand') : receipt.reviewMode === 'queue-unattended' ? t('ohne einzelne Prüfung, so eingestellt') : t('kein Beleg')} · {t('Test: {0}', integrationTest(receipt, t))}</small>
      </li>)}</ol> : <p className="changelog-empty">{t('Keine gespeicherte Karten-Übernahme in diesem Zeitraum. Der Git-Verlauf steht darunter.')}</p>}
      {result.integrationTotal > result.integrationReceipts.length ? <p className="changelog-limit">{t('{0} weitere Übernahmebelege sind nicht einzeln aufgeführt.', result.integrationTotal - result.integrationReceipts.length)}</p> : null}
    </section>
    <section className="changelog-checks" aria-label={t('Lokale Prüf- und Reviewspuren')}><header><h3>{t('Was geprüft wurde')}</h3><p>{t('Lokale Browser-QA und Diff-Kommentare bleiben eigenständige Quellen; sie belegen keine Freigabe eines Git-Commits.')}</p></header>
      {result.qaObservations.length ? <ol>{result.qaObservations.slice(0, 6).map((qa) => <li key={qa.id}><span className={`changelog-check-status changelog-qa-${qa.status}`}>{t(qaStatus[qa.status])}</span><button type="button" className="changelog-source-link" disabled={!onOpenQaReport} onClick={() => onOpenQaReport?.(qa.cardId, qa.id)}>{qa.cardTitle}<ArrowUpRight size={14} aria-hidden="true" /></button><small><time dateTime={qa.endedAt}>{t.date(qa.endedAt, medium)}</time> · {t(checkoutStatus[qa.checkoutState])}</small></li>)}</ol> : <p className="changelog-empty">{t('Keine gespeicherte Browser-QA im Zeitraum.')}</p>}
      {result.reviewActivity.length ? <div className="changelog-review-line"><strong>{t('Diff-Kommentare')}</strong>{result.reviewActivity.slice(0, 5).map((review) => <button key={review.cardId} type="button" className="changelog-source-link" disabled={!onOpenCard} onClick={() => onOpenCard?.(review.cardId)}>{review.cardTitle} · {review.count}<ArrowUpRight size={14} aria-hidden="true" /></button>)}</div> : null}
    </section>
    <section className="changelog-runs" aria-label={t('Gespeicherte Agentenläufe')}><header><h3>{t('Woran Agenten gearbeitet haben')}</h3><p>{t('Gespeicherte Sitzungen mit Kartenzuordnung und echtem Prozessausgang. Ein beendeter Lauf ist noch keine übernommene Änderung.')}</p></header>
      {result.agentRuns.length ? <ol>{result.agentRuns.slice(0, 6).map((run) => <li key={run.id}><span className={`changelog-run-state changelog-run-${run.state}`}>{runStatus(run, t)}</span><div><button type="button" className="changelog-source-link" disabled={!onOpenSession} onClick={() => onOpenSession?.(run.id)}>{run.cardTitle}<ArrowUpRight size={14} aria-hidden="true" /></button><small><AgentIdentity agentId={run.agentId} sessionId={run.id} name={run.agentName} /> · {run.origin === 'queue' ? t('Projekt-Queue') : run.origin === 'workflow' ? t('Workflow') : t('Direkter Lauf')} · {run.state === 'running' ? `${t('Start')} ` : `${t('Ende')} `}<time dateTime={run.endedAt ?? run.startedAt}>{t.date(run.endedAt ?? run.startedAt, medium)}</time>{run.exitCode === null ? '' : ` · ${t('Exit {0}', run.exitCode)}`}</small></div></li>)}</ol> : <p className="changelog-empty">{t('Keine Agentenläufe im Zeitraum oder aktuell laufend.')}</p>}
      {result.agentRunTotal > 6 ? <p className="changelog-limit">{t('{0} weitere Läufe im Zeitraum. Die Ereignisübersicht zeigt höchstens 18 Einträge; alle gespeicherten Sitzungen liegen in Aktivität.', result.agentRunTotal - 6)}</p> : null}
    </section>
    </details>
    {result.state === 'no-repository' && digest.days.length ? <p className="changelog-empty">{t('Der Projektordner ist kein Git-Repository.')}</p>
      : result.state === 'no-commits' && digest.days.length ? <p className="changelog-empty">{t('Dieses Git-Repository hat noch keinen Commit.')}</p>
      : result.commits.length ? <details className="changelog-detail"><summary>{t('Git-Details: {0} {0|Commit|Commits} ansehen', result.commits.length)}</summary><div className="changelog-groups">{byLocalDay(result.commits, t).map((group, index) => <section key={`${group.day}:${index}`} aria-label={group.day}><h3>{group.day}</h3><ol>{group.commits.map((commit) => <li key={commit.hash} id={`commit-${commit.hash}`}><div className="changelog-subject">{commit.subject}</div><div className="changelog-commit-meta"><time dateTime={commit.committedAt}>{t.date(commit.committedAt, medium)}</time><code title={commit.hash}>{commit.hash}</code>{commit.authorName ? <span>{t('Git-Autor: {0}', commit.authorName)}</span> : null}</div>{result.scope === 'saved-worktrees' ? <div className="changelog-provenance" aria-label={t('Commit-Quellen')}>{(commit.sources ?? []).map((source, sourceIndex) => <span key={`${source.kind}:${source.cardId ?? ''}:${sourceIndex}`}>{sourceName(source, t)}</span>)}</div> : null}</li>)}</ol></section>)}</div></details> : null}
    {result.moreAvailable ? <p className="changelog-limit">{t('Weitere Commits sind vorhanden. Die Ansicht zeigt höchstens 100.')}</p> : null}
    {result.scope === 'saved-worktrees' ? <p className="changelog-worktree-summary changelog-limit">{t('{0} gespeicherte Karten-Worktrees geprüft.', result.checkedWorktrees)}</p> : null}
    <p className="changelog-scope">{t('QA beobachtet eine lokale Vorschau; der vom Dev-Server ausgelieferte Code ist keinem Commit nachgewiesen zugeordnet. Diff-Kommentare sind keine Review-Freigabe. Unversionierte Änderungen{0} sind nicht enthalten.', result.scope === 'head' ? ` ${t('und andere Branches')}` : ` ${t('und nicht gespeicherte Branches')}`)}</p>
      </details>
    </div>
    </>}
    <div className="cl-columns">
      <ChangelogCommits result={result} cardId={cardId} gitAuthor={gitAuthor} cardLabel={cardLabel} onOpenCommit={(commit) => setDetail({ kind: 'commit', commit })} />
      <div className="cl-feed">
        <EvidenceTimeline onDetail={setDetail} result={result} days={timeline} incomplete={Boolean(digest.hidden || result.moreAvailable || result.agentRunTotal > result.agentRuns.length || (result.cardEventTotal ?? 0) > (result.cardEvents?.length ?? 0) || (result.codexEventTotal ?? 0) > (result.codexEvents?.length ?? 0) || result.qaTotal > result.qaObservations.length || result.reviewTotal > result.reviewActivity.reduce((sum, item) => sum + item.count, 0) || result.integrationTotal > result.integrationReceipts.length)} selectedBucket={selectedBucket === null ? null : buckets[selectedBucket] ?? null} clearBucket={() => setSelectedBucket(null)} eventFilter={eventFilter} gitAuthor={gitAuthor} agentName={agentName} onOpenCard={onOpenCard} onOpenQaReport={onOpenQaReport} onOpenSession={onOpenSession} />
        {(hidden > 0 || showAll) && <button className="cl-more" type="button" onClick={() => setShowAll(!showAll)}>
          {showAll ? t('Weniger Ereignisse') : t('Weitere Ereignisse anzeigen ({0})', hidden)}</button>}
      </div>
    </div>
    {detail && <ChangelogInspector result={result} detail={detail} onClose={() => setDetail(null)}
      onOpenSession={onOpenSession} onOpenCard={onOpenCard} />}
  </div>;
}

export function ChangelogView({ projectId, cardTitles = [], cardId, onOpenCard, onOpenQaReport, onOpenSession }: { projectId: string;
  cardId?: string;
  cardTitles?: Array<{ id: string; title: string }>;
  onOpenCard?: (cardId: string) => void; onOpenQaReport?: (cardId: string, reportId: string) => void; onOpenSession?: (sessionId: string) => void }) {
  const t = useHistoryText();
  const tx = useWorkspaceText();
  const language = useUiLanguage();
  const filterPanel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      const panel = filterPanel.current;
      if (panel?.open && !panel.contains(event.target as Node)) panel.open = false;
    }
    function closeOnEscape(event: KeyboardEvent) {
      const panel = filterPanel.current;
      if (event.key === 'Escape' && panel?.open) {
        panel.open = false;
        panel.querySelector('summary')?.focus();
      }
    }
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);
  const [period, setPeriod] = useState<ChangelogPeriod>('week');
  const [scope, setScope] = useState<ChangelogScope>(cardId ? 'saved-worktrees' : 'head');
  const [eventFilter, setEventFilter] = useState<ChangelogEventFilter>('all');
  const [gitAuthor, setGitAuthor] = useState('');
  const [agentName, setAgentName] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<ProjectChangelog | null>(null);
  const [shownCard, setShownCard] = useState(cardId);
  if (shownCard !== cardId) {
    // What was read for one card is neither the history of the project nor of another card.
    setShownCard(cardId); setResult(null);
    if (cardId) setScope('saved-worktrees');
  }
  const [marks, setMarks] = useState<{ projectId: string; items: HistoryMilestone[] | null }>();
  const milestones = marks?.projectId === projectId ? marks.items : undefined;
  useEffect(() => {
    let active = true;
    if (typeof window.studio.listMilestones !== 'function') return;
    void window.studio.listMilestones(projectId).then(rows => {
      if (active) setMarks({ projectId, items: rows.filter(row => row.projectId === projectId)
        .map(({ id, projectId, label, commit, createdAt }) => ({ id, projectId, label, commit, createdAt })) });
    }).catch(() => { if (active) setMarks({ projectId, items: null }); });
    return () => { active = false; };
  }, [projectId, refresh]);
  const [integration, setIntegration] = useState<{ projectId: string; items: IntegrationItem[] | null; error: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const currentResult = result?.projectId === projectId ? result : null;
  const currentIntegration = integration?.projectId === projectId ? integration : null;
  const gitAuthors = [...new Set(currentResult?.commits.map((commit) => commit.authorName).filter((name): name is string => Boolean(name)) ?? [])].sort((a, b) => a.localeCompare(b));
  const agentNames = [...new Set([...(currentResult?.agentRuns.map((run) => run.agentName) ?? []), ...(currentResult?.codexEvents?.map((event) => event.agentName) ?? [])])].sort((a, b) => a.localeCompare(b));
  const effectiveAuthor = gitAuthors.includes(gitAuthor) ? gitAuthor : '';
  const effectiveAgent = agentNames.includes(agentName) ? agentName : '';

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setRefresh((value) => value + 1);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [projectId]);
  useEffect(() => {
    let pending: number | null = null;
    let pendingKind: 'output' | 'other' | null = null;
    let lastOutputRefresh = 0;
    const unsubscribe = window.studio.onSessionEvent?.((event) => {
      if (document.visibilityState !== 'visible') return;
      if (pending !== null) {
        if (event.type === 'output' || pendingKind === 'other') return;
        window.clearTimeout(pending);
      }
      pendingKind = event.type === 'output' ? 'output' : 'other';
      const delay = event.type === 'output' ? Math.max(800, 5_000 - (Date.now() - lastOutputRefresh)) : 800;
      pending = window.setTimeout(() => {
        pending = null;
        if (pendingKind === 'output') lastOutputRefresh = Date.now();
        pendingKind = null;
        setRefresh((value) => value + 1);
      }, delay);
    });
    return () => { if (pending !== null) window.clearTimeout(pending); unsubscribe?.(); };
  }, [projectId]);

  useEffect(() => {
    let live = true;
    setLoading(true); setError(''); setCopied(false);
    if (result && (result.projectId !== projectId || result.period !== period || result.scope !== scope)) setResult(null);
    void window.studio.projectChangelog({ projectId, period, scope, ...(cardId && { cardId }) })
      .then((value) => { if (live) setResult(value); })
      .catch((reason: unknown) => { if (live) setError(t.message(reason)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [projectId, period, scope, cardId, refresh]);

  useEffect(() => {
    let live = true;
    void window.studio.integrationQueue(projectId)
      .then((items) => { if (live) setIntegration({ projectId, items, error: '' }); })
      .catch((reason: unknown) => { if (live) setIntegration({ projectId, items: null, error: t.message(reason) }); });
    return () => { live = false; };
  }, [projectId, refresh]);

  async function copy() {
    if (!currentResult || loading) return;
    try { await navigator.clipboard.writeText(changelogMarkdown(currentResult, t)); setCopied(true); setError(''); }
    catch { setError(t('Changelog konnte nicht in die Zwischenablage kopiert werden.')); }
  }

  const running = currentResult?.agentRuns.filter((run) => (!cardId || run.cardId === cardId) &&
    run.state === 'running' && (!effectiveAgent || run.agentName === effectiveAgent));
  const preview = <details className="changelog-preview">
    <summary><Monitor size={15} aria-hidden="true" /> {tx('Projektvorschau')}</summary>
    <ProjectStaticPreviewPanel key={projectId} projectId={projectId} head={currentResult?.head ?? null} />
  </details>;
  return <section className="standard-page changelog-page" aria-label={viewName('changelog', language)}>
    <div className="cl-heading">
      <div className="cl-title"><h2>{viewName('changelog', language)}</h2>
        {running?.length ? <span title={tx('Stand ') + fullTime(currentResult!.checkedAt, language)}>{currentResult!.agentRunTotal > currentResult!.agentRuns.length ? tx('Mindestens ') : ''}{running.length} {running.length === 1 ? tx('aktiver Lauf') : tx('aktive Läufe')}</span> : null}
      </div>
      <div className="changelog-controls">
        <div className="changelog-controls-primary">
          {agentNames.length ? <label><select aria-label={tx('Agenten filtern')} value={effectiveAgent} onChange={(event) => { setAgentName(event.target.value); if (event.target.value) { setGitAuthor(''); setEventFilter('all'); } }}><option value="">{tx('Alle Agenten')}</option>{agentNames.map((name) => <option key={name} value={name}>{name}</option>)}</select></label> : null}
          <label><select aria-label={tx('Zeitraum')} value={period} onChange={(event) => setPeriod(event.target.value as ChangelogPeriod)}><option value="day">{tx('Letzte 24 Stunden')}</option><option value="week">{tx('Letzte 7 Tage')}</option></select></label>
          <button type="button" title={tx('Aktualisieren')} aria-label={tx('Aktualisieren')} className="secondary-button" onClick={() => setRefresh((value) => value + 1)} disabled={loading}><RefreshCw size={15} aria-hidden="true" /></button>
        </div>
        <details ref={filterPanel} className="changelog-controls-extra">
          <summary title={tx('Filter und Export')} aria-label={tx('Filter und Export')}><SlidersHorizontal size={15} />{eventFilter !== 'all' || scope !== 'head' ? tx(' Filter aktiv') : null}</summary>
          <div>
            <label>{tx('Quellen')}<select value={scope} onChange={(event) => setScope(event.target.value as ChangelogScope)}><option value="head">{tx('Nur Projekt-HEAD')}</option><option value="saved-worktrees">{tx('Projekt-HEAD + Karten-Worktrees')}</option></select></label>
            <label>{tx('Verlauf · Ereignisse')}<select aria-label={tx('Ereignisse')} value={eventFilter} onChange={(event) => { const kind = event.target.value as ChangelogEventFilter; setEventFilter(kind); if (kind !== 'run' && kind !== 'codex' && kind !== 'all') setAgentName(''); if (kind !== 'code') setGitAuthor(''); }}><option value="all">{tx('Alle Ereignisse')}</option><option value="run">{tx('Agentenläufe')}</option><option value="codex">{tx('Codex-Ereignisse')}</option><option value="card">{tx('Kartenwechsel')}</option><option value="code">{t('Git-Commits')}</option><option value="milestone">{viewName('milestones', language)}</option><option value="push">{t('Git-Pushes')}</option><option value="integration">{tx('Karten-Übernahmen')}</option><option value="qa">{tx('Browser-QA')}</option><option value="review">{tx('Diff-Reviews')}</option></select></label>
            {gitAuthors.length ? <label>{tx('Verlauf · Git-Autor')}<select aria-label={tx('Git-Autor')} value={effectiveAuthor} onChange={(event) => { setGitAuthor(event.target.value); if (event.target.value) { setAgentName(''); setEventFilter('code'); } }}><option value="">{tx('Alle Git-Autoren')}</option>{gitAuthors.map((author) => <option key={author} value={author}>{author}</option>)}</select></label> : null}
            {!cardId && <button type="button" className="secondary-button" onClick={() => void copy()} disabled={!currentResult || loading}><Clipboard size={15} aria-hidden="true" /> {copied ? tx('Gesamter Bericht kopiert') : tx('Gesamten Bericht kopieren')}</button>}
          </div>
        </details>
      </div>
    </div>
    {error ? <p className="changelog-error" role="alert">{error}{currentResult ? tx(' Der letzte geprüfte Stand bleibt sichtbar.') : ''}</p> : null}
    {milestones === null && <p role="status">{milestoneText[language][1]}</p>}
    {milestones && milestones.length >= 100 && <p role="status">{milestoneText[language][2]} · {milestones.length}</p>}
    {currentResult && currentResult.period === period && currentResult.scope === scope ? <ChangelogReport key={projectId} preview={preview} result={currentResult} integrationItems={currentIntegration?.items ?? null} integrationError={currentIntegration?.error ?? ''} cardTitles={cardTitles} onOpenCard={onOpenCard} onOpenQaReport={onOpenQaReport} onOpenSession={onOpenSession} eventFilter={eventFilter} gitAuthor={effectiveAuthor} agentName={effectiveAgent}
      cardId={cardId} milestones={milestones ?? undefined} onRefresh={error ? undefined : () => setRefresh(value => value + 1)} /> : loading ? <p role="status">{tx('Projektverlauf wird gelesen…')}</p> : null}
  </section>;
}
