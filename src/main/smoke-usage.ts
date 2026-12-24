import type { BrowserWindow } from 'electron';
import type { StudioStore } from './store';
import { CodexJsonlOutput } from './codex-jsonl';
import { beginModelCall, withModelCalls } from './model-calls';
import { recordCodexObservedEvents } from './codex-observed-events';
import { ClaudeJsonlOutput } from './claude-jsonl';

/** Visible Usage acceptance with synthetic SQLite data and no provider call. */
export async function runUsageSmoke(window: BrowserWindow, store: StudioStore, root: string): Promise<void> {
  const project = store.createProject({ name: 'Usage Smoke', path: root });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const agentId = store.agents()[0]!.id;
  const card = (title: string) => store.createCard({ projectId: project.id, columnId, title });
  const direct = store.createSession({ cardId: card('Direct run').id, agentId });
  const decoder = new CodexJsonlOutput();
  const receipt = JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1200, cached_input_tokens: 960, output_tokens: 35 } });
  const command = JSON.stringify({ type: 'item.completed', item: { id: 'item_1', type: 'command_execution', command: 'synthetic', exit_code: 0, status: 'completed' } });
  const tool = JSON.stringify({ type: 'item.completed', item: { id: 'item_2', type: 'web_search', query: 'synthetic' } });
  decoder.feed([command, command, tool, receipt, receipt, ''].join('\n'));
  recordCodexObservedEvents(store, direct.id, decoder.drainEvents());
  store.finishSession(direct.id, 'exited', 0);
  const flowCard = card('Workflow run');
  const flow = store.createWorkflow({ projectId: project.id, name: 'Usage route', cardIds: [flowCard.id], steps: [
    { id: 'run', columnId, agentId, requireApproval: false },
  ] });
  store.ensureWorkflowProgress(flow.id, 0, [flowCard.id]);
  const linked = store.createSession({ cardId: flowCard.id, agentId });
  store.beginWorkflowCard(flow.id, 0, flowCard.id, linked.id);
  const claude = new ClaudeJsonlOutput();
  claude.feed(JSON.stringify({ type: 'result', subtype: 'success', result: 'Synthetic', total_cost_usd: 1.25,
    modelUsage: { 'claude-opus-5-6': { inputTokens: 100, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, outputTokens: 10 } } }));
  claude.flush();
  recordCodexObservedEvents(store, linked.id, claude.drainEvents());
  store.finishSession(linked.id, 'exited', 0);
  const queueCard = card('Queue run');
  const queue = store.createWorkflow({ projectId: project.id, name: 'Usage queue', cardIds: [queueCard.id], steps: [
    { id: 'run', columnId, agentId, requireApproval: false },
  ] });
  store.db.prepare('INSERT INTO queue_runs (project_id, card_id, workflow_id) VALUES (?, ?, ?)').run(project.id, queueCard.id, queue.id);
  store.ensureWorkflowProgress(queue.id, 0, [queueCard.id]);
  const queued = store.createSession({ cardId: queueCard.id, agentId });
  store.beginWorkflowCard(queue.id, 0, queueCard.id, queued.id);
  store.finishSession(queued.id, 'failed', 2);
  const old = store.createSession({ cardId: card('Historical run').id, agentId });
  store.finishSession(old.id, 'stopped', null);
  store.db.prepare('DELETE FROM session_usage_origins WHERE session_id = ?').run(old.id);
  store.db.prepare('UPDATE sessions SET ended_at = NULL WHERE id = ?').run(old.id);
  const launch = store.db.prepare(`INSERT INTO session_run_evidence (session_id, agent_name, agent_kind, mode, configured_model, configured_effort,
    profile_argument_count, sources_json, prompt_delivery, git_scope, git_checked_at, version_check, recorded_at)
    VALUES (?, 'Synthetic', 'codex', 'one-shot', ?, ?, 0, '[]', 'none', 'none', ?, 'unchecked', ?)`);
  const recordedAt = new Date().toISOString();
  launch.run(direct.id, 'synthetic-large', 'high', recordedAt, recordedAt);
  launch.run(queued.id, 'synthetic-small', 'low', recordedAt, recordedAt);
  launch.run(linked.id, null, null, recordedAt, recordedAt);
  store.db.prepare("UPDATE session_run_evidence SET agent_kind = 'claude' WHERE session_id = ?").run(linked.id);
  store.db.prepare('UPDATE session_run_evidence SET git_head = ? WHERE session_id IN (?, ?)').run('a'.repeat(40), direct.id, queued.id);
  const gitResult = store.db.prepare(`INSERT INTO session_run_git_result (session_id, git_scope, git_head, git_dirty, git_checked_at, files_json, file_count, truncated, preexisting_changes)
    VALUES (?, 'project', ?, 0, ?, '[]', ?, 0, 0)`);
  const gitLines = store.db.prepare('INSERT INTO session_run_git_lines (session_id, added, removed, uncounted, mixed, keys_json) VALUES (?, ?, ?, 0, 0, ?)');
  gitResult.run(direct.id, 'b'.repeat(40), recordedAt, 2);
  gitLines.run(direct.id, 1200, 30, '["one","two"]');
  gitResult.run(queued.id, 'c'.repeat(40), recordedAt, 1);
  gitLines.run(queued.id, 10, 5, '["one"]');
  const minute = (count: number) => new Date(Date.parse(store.session(direct.id).startedAt) + count * 60_000).toISOString();
  store.db.prepare('UPDATE sessions SET ended_at = ? WHERE id = ?').run(minute(20), direct.id);
  store.db.prepare("INSERT INTO agent_question_answers (id, project_id, answer, created_at) VALUES ('usage-answer', ?, 'Synthetic', ?)").run(project.id, minute(10));
  store.db.prepare(`INSERT INTO agent_questions (id, project_id, card_id, session_id, request_id, card_revision, question, asked_at, answer_id)
    VALUES ('usage-question', ?, ?, ?, 'usage-request', 1, 'Synthetic', ?, 'usage-answer')`).run(project.id, direct.cardId, direct.id, minute(5));
  await withModelCalls(store.db, 'discussProject', { projectId: project.id }, async () => beginModelCall().end(true, { inputTokens: 700, cachedInputTokens: 0, outputTokens: 77 }));
  await withModelCalls(store.db, 'discussIdea', { projectId: project.id }, async () => beginModelCall().end(false, null));
  const source = store.usageSessions({ projectId: project.id, since: new Date(Date.now() - 86_400_000).toISOString() });
  if (source.sessions.length !== 4 || source.sessions.find((item) => item.id === old.id)?.origin !== 'unknown'
    || source.sessions.find((item) => item.id === queued.id)?.origin !== 'queue'
    || source.sessions.find((item) => item.id === linked.id)?.cardTitle !== 'Workflow run')
    throw new Error('Usage metadata does not match synthetic sources.');
  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 75));
      }
      throw new Error('Usage UI timeout: ' + label);
    };
    const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
    picker.click();
    const choice = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
      .find((item) => item.getAttribute('aria-label') === 'Usage Smoke auswählen'), 'project choice');
    choice.click();
    // The project picker takes the focus back in the next frame. A window nobody sees may draw that frame a second later.
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const openUsage = async () => {
      const history = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
        .find((item) => item.querySelector('.nav-label')?.textContent?.trim() === 'Verlauf'), 'history navigation');
      history.click();
      const usage = await wait(() => document.querySelector('.project-history-nav [data-history-view="usage"]'), 'usage navigation');
      usage.click();
      await wait(() => document.querySelector('.usage-panel .usage-tiles'), 'usage figures');
    };
    const plain = (element) => (element?.textContent ?? '').replace(/\\s/g, ' ');
    const tile = (name) => plain(document.querySelector('.usage-tile[data-measure="' + name + '"]'));
    const tab = (name) => [...document.querySelectorAll('.usage-tabs button')].find((item) => item.textContent === name);
    const groups = () => [...document.querySelectorAll('.usage-breakdown tbody tr')];
    const group = (name) => groups().find((row) => row.querySelector('.usage-group').textContent === name);
    await openUsage();
    // 1,235 tokens of Codex and 110 of Claude Code, which also names its cost.
    if (!tile('tokens').startsWith('Token1.345') || !tile('tokens').includes('Aus 2 von 4 Läufen') || !tile('cost').startsWith('Listenpreis1,25 $')
      || !tile('cost').includes('Aus 1 von 4 Läufen') || !tile('runs').startsWith('Läufe4') || !tile('runs').includes('1 fehlgeschlagen'))
      throw new Error('Figures or their coverage are wrong: ' + ['tokens', 'cost', 'runs'].map(tile).join(' | '));
    const figure = (name) => plain(document.querySelector('.usage-work [data-figure="' + name + '"] dd'));
    // One run was active for 15 of its 20 minutes, the two other single runs ended at once.
    const expected = { freshInput: '340', cacheRead: '960', output: '45', commands: '1', tools: '1', changedFiles: '2', changedLines: '+1.210 −35', averageActive: '5 min', averageWaiting: '5 min' };
    for (const [name, value] of Object.entries(expected))
      if (figure(name) !== value) throw new Error('Wrong figure ' + name + ': ' + figure(name));
    const method = plain(document.querySelector('.usage-method'));
    for (const part of ['Läufe mit Messwert: 2 von 4', 'Ohne Listenpreis: 3', 'Bei 1 davon stammt der Betrag von Claude Code selbst', 'Verglichene Läufe: 2 von 4', 'Messbare Läufe: 3 von 4'])
      if (!method.includes(part)) throw new Error('The basis of the figures is not named: ' + part);
    const calls = plain(document.querySelector('.usage-calls'));
    if (!calls.includes('Manager1777 Token') || !calls.includes('Ideenraum1Token nicht erfasst · 1 fehlgeschlagen')) throw new Error('Calls outside of runs are wrong: ' + calls);
    const today = await wait(() => [...document.querySelectorAll('.usage-day')]
      .find((item) => item.getAttribute('aria-label')?.includes('1.345 Token') && item.getAttribute('aria-label').includes('2 von 4')), 'token history');
    if (!today.querySelector('.is-missing')) throw new Error('Runs without a reading are not marked in the token history.');
    today.click();
    await wait(() => today.getAttribute('aria-pressed') === 'true', 'day selection');
    document.querySelector('.usage-selection button').click();
    await wait(() => today.getAttribute('aria-pressed') === 'false', 'whole period');
    if (!group('claude-opus-5-6') || !group('synthetic-large') || !group('Nicht angegeben')) throw new Error('Recorded models are not told apart: ' + groups().map(plain).join(' | '));
    if (!plain(group('synthetic-large')).includes('Nicht erfasst')) throw new Error('A model without a known price must not show one.');
    const recent = [...document.querySelectorAll('.usage-recent-row')];
    if (recent.length !== 4 || !recent.some((row) => row.textContent?.includes('Queue run') && row.textContent?.includes('Fehlgeschlagen') && row.textContent?.includes('Warteschlange'))
      || !recent.some((row) => row.textContent?.includes('Historical run') && row.textContent?.includes('Zeit unbekannt') && row.textContent?.includes('Startweg ungeklärt'))
      || !document.querySelector('.usage-runs').textContent.includes('davon 5 min gewartet'))
      throw new Error('Source-backed runs are missing or misclassified.');
    const titles = () => [...document.querySelectorAll('.usage-run-open')].map((item) => item.firstChild.textContent);
    document.querySelector('.usage-filter-toggle').click();
    const model = await wait(() => document.querySelector('.usage-filters select[aria-label="Modell"]'), 'filters');
    model.value = '=synthetic-large';
    model.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => titles().join() === 'Direct run' && tile('runs').startsWith('Läufe1'), 'model filter');
    document.querySelector('.usage-filters button').click();
    await wait(() => titles().length === 4 && document.activeElement?.closest('.usage-filters'), 'cleared filter');
    document.querySelector('.usage-runs th.is-tokens button').click();
    await wait(() => document.querySelector('.usage-runs th.is-tokens').getAttribute('aria-sort') === 'descending' && titles()[0] === 'Direct run', 'sorting by tokens');
    document.querySelector('.usage-runs th.is-lines button').click();
    await wait(() => document.querySelector('.usage-runs th.is-lines').getAttribute('aria-sort') === 'descending' && titles().slice(0, 2).join() === 'Direct run,Queue run'
      && document.querySelector('.usage-runs td.is-lines').textContent.startsWith('+1.200 −30'), 'sorting by lines');
    const opener = [...document.querySelectorAll('.usage-run-open')].find((item) => item.textContent.startsWith('Queue run'));
    opener.focus();
    opener.click();
    await wait(() => document.querySelector('.activity-transcript-dialog')?.textContent.includes('Queue run'), 'stored run behind a row');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait(() => !document.querySelector('.activity-transcript-dialog') && document.activeElement === opener, 'focus back on the row');
    [...document.querySelectorAll('.is-period button')].find((item) => item.textContent === '12 Wochen').click();
    await wait(() => document.querySelectorAll('.usage-day').length === 12 && tile('runs').startsWith('Läufe4'), 'twelve weeks');
    [...document.querySelectorAll('.usage-switch button')].find((item) => item.textContent === 'Alle Projekte').click();
    await wait(() => group('Usage Smoke'), 'all projects');
    [...document.querySelectorAll('.usage-switch button')].find((item) => item.textContent === 'Dieses Projekt').click();
    await wait(() => tab('Workflow') && !group('Usage Smoke'), 'this project');
    tab('Workflow').click();
    const queueLink = await wait(() => group('Usage queue')?.querySelector('.usage-group-open'), 'workflow groups');
    if (!group('Usage route')) throw new Error('Stored workflow runs are not visible.');
    queueLink.focus();
    if (document.activeElement !== queueLink) throw new Error('Workflow source is not keyboard focusable.');
    queueLink.click();
    await wait(() => document.getElementById('workflow-' + ${JSON.stringify(queue.id)})?.textContent?.includes('Usage queue'), 'workflow source navigation');
    await openUsage();
    tab('Karte').click();
    const missing = await wait(() => group('Historical run'), 'card groups');
    if (!plain(missing.querySelector('[data-label="Laufzeit"]')).includes('Nicht erfasst')) throw new Error('Unknown task duration must not be displayed as zero.');
    group('Workflow run').querySelector('.usage-group-open').click();
    await wait(() => document.querySelector('.card-drawer')?.textContent?.includes('Workflow run'), 'task source navigation');
    return true;
  })()`);
}
