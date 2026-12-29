import type { AgentQuestion } from '../shared/agent-questions';
import type { RunLinkedQa, SessionRunEvidence } from '../shared/session-evidence';
import type { ProjectSnapshot, Session } from '../shared/types';
import type { AgentFeedItem } from './agent-feed-types';
import { limitNext } from './components/UsageLimit';
import { standstillLine, standstillName } from './components/standstill-language';
import { usageLimitCopy } from './components/usage-limit-language';
import type { LanguagePreference } from './language';
import { boardLabels } from './board-language';

const copy = {
  de: {
    agent: 'Unbekannter Agent', running: 'Läuft', question: 'Rückfrage offen', failed: 'Lauf fehlgeschlagen',
    interrupted: 'Lauf unterbrochen', stopped: 'Lauf gestoppt', exited: 'Prozess beendet', code: 'Exit-Code',
    files: 'Abweichende Dateien', before: 'Änderungen schon vor dem Start', dirty: 'Nicht eingecheckte Änderungen',
    qa: 'Verknüpfte Browser-QA', passed: 'ohne erfasste Fehler', failedQa: 'mit Fehlern', error: 'unvollständig',
    tests: 'Tests', blockers: 'Blocker', changes: 'Änderungen',
  },
  en: {
    agent: 'Unknown agent', running: 'Running', question: 'Open question', failed: 'Run failed',
    interrupted: 'Run interrupted', stopped: 'Run stopped', exited: 'Process exited', code: 'Exit code',
    files: 'Files differing from the starting revision', before: 'Pre-existing changes', dirty: 'Uncommitted changes',
    qa: 'Linked browser QA', passed: 'without recorded errors', failedQa: 'with errors', error: 'incomplete',
    tests: 'Tests', blockers: 'Blockers', changes: 'Changes',
  },
  fr: {
    agent: 'Agent inconnu', running: 'En cours', question: 'Question en attente', failed: 'Échec de l’exécution',
    interrupted: 'Exécution interrompue', stopped: 'Exécution arrêtée', exited: 'Processus terminé', code: 'Code de sortie',
    files: 'Fichiers différents de la version initiale', before: 'Modifications préexistantes', dirty: 'Modifications non validées',
    qa: 'Contrôles du navigateur associés', passed: 'sans erreur détectée', failedQa: 'avec erreurs', error: 'incomplets',
    tests: 'Tests', blockers: 'Points bloquants', changes: 'Modifications',
  },
  'zh-CN': {
    agent: '未知智能体', running: '运行中', question: '有待回答的问题', failed: '运行失败',
    interrupted: '运行中断', stopped: '已停止运行', exited: '进程已退出', code: '退出代码',
    files: '与起始版本不同的文件数', before: '启动前已有更改', dirty: '存在未提交的更改',
    qa: '关联的浏览器检查', passed: '未记录错误', failedQa: '有错误', error: '未完成',
    tests: '测试', blockers: '阻碍因素', changes: '更改',
  },
  ru: {
    agent: 'Неизвестный агент', running: 'Выполняется', question: 'Открытый вопрос', failed: 'Ошибка выполнения',
    interrupted: 'Выполнение прервано', stopped: 'Выполнение остановлено', exited: 'Процесс завершён', code: 'Код выхода',
    files: 'Файлов с отличиями от исходной версии', before: 'Изменения до запуска', dirty: 'Есть незакоммиченные изменения',
    qa: 'Связанные проверки в браузере', passed: 'без замеченных ошибок', failedQa: 'с ошибками', error: 'не завершено',
    tests: 'Тесты', blockers: 'Препятствия', changes: 'Изменения',
  },
};
type Copy = typeof copy.de;

function visibleText(value: string) {
  return value.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '').trim();
}

/** Project only final-answer fields. Model claims never populate the Git or QA receipts. */
export function readableCardReply(message: string | null, language: LanguagePreference) {
  return finalReport(message ?? undefined, copy[language]);
}

function finalReport(message: string | undefined, t: Copy): string | undefined {
  if (!message) return;
  const body = message.replace(/^[ \t]*\[(?:JARVIS_STEP_DONE|BRANCHLOOM_REVIEW_PASS)\][ \t]*$/gm, '').trim();
  let text = body;
  if (/^(?:\{|\[\s*[{["\]]|`{3}json\b|`{3}\s*\{)/i.test(body)) {
    const json = body.replace(/^`{3}(?:json)?\s*\n([\s\S]+)\n`{3}$/i, '$1');
    let data: unknown;
    try { data = JSON.parse(json); } catch { return; }
    if (!data || typeof data !== 'object' || Array.isArray(data) || 'type' in data || 'role' in data) return;
    const fields = data as Record<string, unknown>;
    const summary = [fields.summary, fields.result, fields.answer, fields.report, fields.message]
      .find((value): value is string => typeof value === 'string' && !!value.trim());
    const section = (name: string, value: unknown) => {
      const contents = Array.isArray(value) ? value.filter(item => typeof item === 'string').join(' · ') : value;
      return typeof contents === 'string' && contents.trim() ? name + ' — ' + contents.trim() : undefined;
    };
    text = [summary, section(t.changes, fields.changes), section(t.tests, fields.tests),
      section(t.blockers, fields.blockers ?? fields.blocker)].filter(Boolean).join('\n');
  }
  if (/\x1b|<\/?(?:think|thinking|reasoning|analysis|tool_call)\b|<\|(?:channel|analysis)\|>/i.test(text)) return;
  return visibleText(text) || undefined;
}

function linkedChecks(rows: RunLinkedQa[], startedAt: string, t: Copy) {
  const reports = rows.filter(row => row.reportId && ['passed', 'failed', 'error'].includes(row.status)
    && Date.parse(row.startedAt) >= Date.parse(startedAt)
    && Date.parse(row.endedAt) >= Date.parse(row.startedAt) && Date.parse(row.linkedAt) >= Date.parse(row.endedAt))
    .sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt));
  const selected = reports.find(row => row.status !== 'passed') ?? reports[0];
  if (!selected) return;
  const checks = [t.qa];
  for (const status of ['passed', 'failed', 'error'] as const) {
    const count = reports.filter(row => row.status === status).length;
    if (count) checks.push(count + ' ' + (status === 'failed' ? t.failedQa : t[status]));
  }
  const qaReportIds = [...new Set(reports.map(row => row.reportId))].sort();
  return { checks: checks.join(' · '), qaReportId: selected.reportId, qaReportIds, checkFailed: selected.status !== 'passed' };
}

function gitObservation(session: Session, receipt: SessionRunEvidence | undefined, t: Copy, language: LanguagePreference) {
  const start = receipt?.launch?.git, result = receipt?.gitResult;
  const hash = /^(?!0+$)(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
  if (!session.endedAt || !start?.head || !result?.git.head || start.scope !== result.git.scope
    || start.scope !== (session.worktreePath ? 'card-worktree' : 'project')
    || !hash.test(start.head) || !hash.test(result.git.head) || start.head.length !== result.git.head.length
    || !Number.isSafeInteger(result.fileCount) || result.fileCount < 0
    || !(Date.parse(result.git.checkedAt) >= Date.parse(session.endedAt))) return;
  // The snapshot includes pre-existing differences and cannot identify the author of a commit.
  const notes = [t.files + ' ' + result.fileCount];
  if (start.dirty === null || result.preexistingChanges === null) notes.push(boardLabels(language)('initialStateUnknown'));
  else if (result.preexistingChanges || start.dirty) notes.push(t.before);
  if (result.git.dirty) notes.push(t.dirty);
  return { commit: result.git.head, notes };
}

/** One local event per stored session. Never use terminal output, card text or another attempt as a result. */
export function agentRunReports(snapshot: ProjectSnapshot, language: LanguagePreference,
  evidence: SessionRunEvidence[] = [], questions: AgentQuestion[] = []): AgentFeedItem[] {
  const projectId = snapshot.project.id, t = copy[language];
  const cards = new Map(snapshot.cards.filter(card => card.projectId === projectId).map(card => [card.id, card]));
  const agents = new Map(snapshot.agents.map(agent => [agent.id, agent.name]));
  const receipts = new Map(evidence.filter(row => row.projectId === projectId && (!row.launch || row.launch.sessionId === row.sessionId))
    .map(row => [row.sessionId, row]));
  const sessions = snapshot.sessions.filter(row => row.projectId === projectId && Number.isFinite(Date.parse(row.startedAt)))
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  const seen = new Set<string>(), latest = new Map<string, number>();
  const items: AgentFeedItem[] = [];
  for (const session of sessions) {
    const { id, cardId, agentId, startedAt, endedAt, state, exitCode } = session;
    const card = cards.get(cardId);
    if (!card || seen.has(id)) continue;
    seen.add(id);
    const previous = latest.get(cardId);
    if (previous === undefined) latest.set(cardId, Date.parse(startedAt));
    const running = state === 'running';
    const superseded = previous !== undefined && previous > Date.parse(startedAt);
    const interrupted = state === 'failed' && snapshot.interruptedSessions?.some(row =>
      row.projectId === projectId && row.cardId === cardId && row.sessionId === id);
    const question = running && !superseded && !card.archivedAt ? questions.filter(row =>
      row.projectId === projectId && row.cardId === cardId && row.sessionId === id && row.receivable
      && row.delivery === 'open' && row.answerId === null && row.sessionState === 'running' && !row.cardArchived
      && row.currentRevision === row.cardRevision && (!snapshot.team || snapshot.team.revisions[cardId] === row.cardRevision)
      && Date.parse(row.askedAt) >= Date.parse(startedAt))
      .sort((a, b) => Date.parse(b.askedAt) - Date.parse(a.askedAt))[0] : undefined;
    const stuck = running && !superseded && !question && !card.archivedAt ? session.standstill : undefined;
    const saved = receipts.get(id);
    const receipt = saved?.cardId === cardId ? saved : undefined;
    const launch = receipt?.launch;
    const end = !running && endedAt && Date.parse(endedAt) >= Date.parse(startedAt) ? endedAt : undefined;
    const git = end ? gitObservation(session, receipt, t, language) : undefined;
    const report = end && state === 'exited' && exitCode === 0 && launch?.mode === 'one-shot' && ['codex', 'claude'].includes(launch.agentKind)
      ? finalReport(receipt?.finalMessage, t) : undefined;
    const notes = git?.notes ?? [];
    if (!running && exitCode !== null) notes.unshift(t.code + ' ' + exitCode);
    items.push({
      id: 'local:' + id, sessionId: id, projectId, source: 'local', cardId, cardTitle: card.title, canOpenCard: !card.archivedAt,
      agentId, agentName: launch?.agentName || agents.get(agentId) || t.agent,
      at: question?.askedAt ?? end ?? startedAt,
      state: running ? 'running' : session.limitWait?.ask || state === 'failed' ? 'attention' : state === 'stopped' ? 'stopped' : 'finished',
      label: question ? t.question : stuck ? standstillName(language, stuck) : interrupted ? t.interrupted : session.limitWait ? usageLimitCopy(language).reached : t[state],
      ...(superseded && !running && { superseded: true }),
      ...(!superseded && !card.completedAt && !card.archivedAt && card.nextStep?.trim() && { nextStep: visibleText(card.nextStep).slice(0, 180) }),
      ...(question ? { questionId: question.id, detail: visibleText(question.question) } : notes.length ? { detail: notes.join(' · ') } : {}),
      ...(stuck && { stuck: { since: stuck.since, text: standstillLine(language, stuck) } }),
      ...(session.limitWait && { limit: limitNext(language, session.limitWait) }),
      ...(report && { report }), ...(git && { commit: git.commit }),
      ...linkedChecks(receipt?.linkedQa ?? [], startedAt, t),
    });
  }
  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id));
}
