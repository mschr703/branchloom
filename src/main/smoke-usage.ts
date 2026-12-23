import type { BrowserWindow } from 'electron';
import type { StudioStore } from './store';
import { CodexJsonlOutput } from './codex-jsonl';
import { beginModelCall, withModelCalls } from './model-calls';
import { recordCodexObservedEvents } from './codex-observed-events';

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
    const openActivity = async () => {
      const history = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
        .find((item) => item.querySelector('.nav-label')?.textContent?.trim() === 'Verlauf'), 'history navigation');
      history.click();
      const activity = await wait(() => document.querySelector('.project-history-nav [data-history-view="activity"]'), 'activity navigation');
      activity.click();
    };
    await openActivity();
    const usageTab = await wait(() => [...document.querySelectorAll('.activity-section-switch button')]
      .find((item) => item.textContent?.trim() === 'Nutzung'), 'usage tab');
    usageTab.click();
    const panel = await wait(() => document.querySelector('.usage-panel .usage-origin'), 'usage origins');
    const rows = [...panel.querySelectorAll('dl > div')].map((row) => row.textContent?.trim());
    if (!rows.includes('Projektwarteschlange1') || !rows.includes('Workflow1')
      || !rows.includes('Ohne Workflow1') || !rows.includes('Historisch ungeklärt1'))
      throw new Error('Usage source counts differ from stored run origins: ' + JSON.stringify(rows));
    const consumption = document.querySelector('.usage-consumption');
    const figure = (name) => [...(consumption?.querySelectorAll('dl > div') ?? [])]
      .find((item) => item.querySelector('dt')?.textContent === name)?.querySelector('dd')?.textContent;
    if (figure('Token gesamt') !== '1.235' || figure('Aus Cache gelesen') !== '960' || figure('Neue Eingabe') !== '240'
      || figure('Ausgabe') !== '35' || figure('Kosten') !== 'Nicht erfasst' || !consumption.textContent.includes('1 von 4'))
      throw new Error('Missing provider usage, coverage or cache details.');
    const steps = document.querySelector('.usage-work')?.textContent ?? '';
    if (!steps.includes('Befehle1') || !steps.includes('Werkzeugaufrufe1') || !steps.includes('Gezählte Läufe: 1 von 4')
      || !steps.includes('KontextverdichtungenNicht erfasst')) throw new Error('Counted work or its coverage is wrong: ' + steps);
    const time = document.querySelector('.usage-time')?.textContent ?? '';
    // One run was active for 15 of its 20 minutes, the other single run ended at once.
    if (!time.includes('Durchschnittlich aktiv7 minEinzelläufe: 2') || !time.includes('gewartet5 minLäufe mit Fragen: 1') || !time.includes('Messbare Läufe: 2 von 4')
      || !document.querySelector('.usage-runs').textContent.includes('davon 5 min gewartet')) throw new Error('Working or waiting time is wrong: ' + time);
    const calls = document.querySelector('.usage-calls')?.textContent ?? '';
    if (!calls.includes('Alle Aufrufe2777 Token') || !calls.includes('Manager1777 Token') || !calls.includes('Ideenraum1Token nicht erfasst')
      || !calls.includes('Aufrufe mit Messwert: 1 von 2')) throw new Error('Calls outside of runs are wrong: ' + calls);
    const changed = document.querySelector('.usage-changes')?.textContent ?? '';
    if (!changed.includes('Geänderte Dateien2') || !changed.includes('Davon in mehreren Läufen: 1') || !changed.includes('Hinzugefügte Zeilen1.210')
      || !changed.includes('Entfernte Zeilen35') || !changed.includes('Verglichene Läufe: 2 von 4')) throw new Error('Git comparison or its coverage is wrong: ' + changed);
    const measure = [...document.querySelectorAll('.usage-measure button')].find((item) => item.textContent === 'Token');
    measure.click();
    const today = await wait(() => [...document.querySelectorAll('.usage-day')]
      .find((item) => item.getAttribute('aria-label')?.includes('1.235 Token') && item.getAttribute('aria-label').includes('1 von 4')), 'token history');
    if (!today.querySelector('.is-missing')) throw new Error('Runs without a reading are not marked in the token history.');
    today.click();
    await wait(() => today.getAttribute('aria-pressed') === 'true', 'day selection');
    document.querySelector('.usage-selection button').click();
    await wait(() => today.getAttribute('aria-pressed') === 'false', 'whole period');
    const outcomes = document.querySelector('.usage-outcomes')?.textContent ?? '';
    if (!outcomes.includes('2 erfolgreich beendet') || !outcomes.includes('1 gestoppt') || !outcomes.includes('0 ungeklärt'))
      throw new Error('Stored run outcomes are not shown accurately.');
    const recent = [...document.querySelectorAll('.usage-recent-row')];
    if (recent.length !== 4 || !recent.some((row) => row.textContent?.includes('Queue run') && row.textContent?.includes('Fehlgeschlagen'))
      || !recent.some((row) => row.textContent?.includes('Historical run') && row.textContent?.includes('Zeit unbekannt')))
      throw new Error('Recent source-backed runs are missing or misclassified.');
    const titles = () => [...document.querySelectorAll('.usage-run-open')].map((item) => item.firstChild.textContent);
    const model = document.querySelector('.usage-filters select[aria-label="Modell"]');
    if (!model || [...model.options].map((item) => item.textContent).sort().join() !== 'Modell: alle,Nicht angegeben (2),synthetic-large (1),synthetic-small (1)')
      throw new Error('Recorded models are not offered as a filter: ' + model?.textContent);
    model.value = '=synthetic-large';
    model.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => titles().join() === 'Direct run' && document.querySelector('.usage-primary strong').textContent === '1', 'model filter');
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
    const taskLinks = [...document.querySelectorAll('.usage-card-list button')];
    if (taskLinks.length !== 4 || !taskLinks.some((item) => item.textContent?.includes('Workflow run')))
      throw new Error('Stored task run breakdown is not visible.');
    if (!taskLinks.some(item => item.textContent.includes('Direct run') && item.textContent.includes('1.235 Token'))
      || !taskLinks.some(item => item.textContent.includes('Workflow run') && item.textContent.includes('Tokenverbrauch unbekannt')))
      throw new Error('Per-card token coverage does not match the stored receipts.');
    if (!taskLinks.some((item) => item.textContent?.includes('Historical run') && item.textContent?.includes('Laufzeit nicht belegt')))
      throw new Error('Unknown task duration must not be displayed as zero.');
    taskLinks[0].focus();
    if (document.activeElement !== taskLinks[0]) throw new Error('Task source is not keyboard focusable.');
    const links = [...document.querySelectorAll('.usage-workflow-list button')];
    if (links.length !== 2 || !links.some((item) => item.textContent?.includes('Usage route'))
      || !links.some((item) => item.textContent?.includes('Usage queue')))
      throw new Error('Stored workflow and queue runs are not visible.');
    links[0].focus();
    if (document.activeElement !== links[0]) throw new Error('Workflow source is not keyboard focusable.');
    const queueLink = links.find((item) => item.textContent?.includes('Usage queue'));
    queueLink.click();
    await wait(() => document.getElementById('workflow-' + ${JSON.stringify(queue.id)})?.textContent?.includes('Usage queue'), 'workflow source navigation');
    await openActivity();
    const usageAgain = await wait(() => [...document.querySelectorAll('.activity-section-switch button')]
      .find((item) => item.textContent?.trim() === 'Nutzung'), 'usage tab after workflow');
    usageAgain.click();
    const taskLink = await wait(() => [...document.querySelectorAll('.usage-card-list button')]
      .find((item) => item.textContent?.includes('Workflow run')), 'task source link');
    taskLink.click();
    await wait(() => document.querySelector('.card-drawer')?.textContent?.includes('Workflow run'), 'task source navigation');
    return true;
  })()`);
}
