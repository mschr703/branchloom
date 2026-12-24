import { queueTakesFrom } from '../../shared/queue-route';
import { useState } from 'react';
import type { ProjectSnapshot } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { AgentIdentity } from './AgentIdentity';
import { emptyTask, TaskComposer, taskStarted, type TaskDraft } from './TaskComposer';
import { taskComposerText, taskFailure } from './task-composer-language';

/** Unfinished tasks by project, until they are created, discarded or the app closes. They never reach the disk. */
const drafts = new Map<string, TaskDraft>();

export function LocalTaskComposer({ snapshot, language, columnId, title, refresh, onClose, onCreated, returnTo }: {
  snapshot: ProjectSnapshot; language: LanguagePreference;
  /** Column and title that were chosen before the window opened. */
  columnId: string; title?: string;
  refresh: () => Promise<unknown>; onClose: () => void; onCreated: (cardId: string, columnId: string) => void;
  returnTo?: () => HTMLElement | null | undefined;
}) {
  const t = taskComposerText(language), { project } = snapshot;
  const [draft, setDraft] = useState(() => {
    const open = drafts.get(project.id);
    return open ? { ...open, columnId, title: open.title.trim() ? open.title : title ?? '' } : emptyTask(columnId, title);
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const columns = [...snapshot.columns].sort((a, b) => a.position - b.position);
  const column = columns.find(item => item.id === draft.columnId);
  const agent = snapshot.agents.find(item => item.id === column?.agentId);

  function change(update: (draft: TaskDraft) => TaskDraft) {
    setError('');
    setDraft(current => {
      const next = update(current);
      if (taskStarted(next)) drafts.set(project.id, next); else drafts.delete(project.id);
      return next;
    });
  }
  async function submit() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const card = await window.studio.createCard({ projectId: project.id, columnId: draft.columnId, title: draft.title.trim(),
        description: draft.description.trimEnd(), priority: draft.priority, labels: draft.labels, files: draft.files.map(file => file.id) });
      drafts.delete(project.id);
      await refresh();
      onCreated(card.id, card.columnId);
    } catch (reason) {
      setError(taskFailure(reason, language));
      setBusy(false);
    }
  }
  return <TaskComposer project={project.name} columns={columns} draft={draft} change={change} language={language}
    readers={snapshot.team && t('readersLabels')} labels={{ catalog: snapshot.projectLabels ?? [], create: async (name, color) => {
      await window.studio.saveProjectLabel({ projectId: project.id, id: null, name, color, revision: null });
      await refresh();
      return true;
    } }}
    files={{ note: t(snapshot.team ? 'filesShared' : 'filesLocal') }}
    warning={column && queueTakesFrom(snapshot.queue?.state, column) ? t('queueRuns', column.name) : undefined}
    error={error} busy={busy} submit={() => void submit()} onClose={onClose} returnTo={returnTo}
    discard={() => {
      drafts.delete(project.id);
      if (draft.files.length) void window.studio.releaseCardFiles(draft.files.map(file => file.id)).catch(() => undefined);
      onClose();
    }}
    execution={<>
      <dl><dt>{t('columnAgent')}</dt><dd>{agent ? <AgentIdentity agent={agent} /> : t('noAgent')}</dd>
        <dt>{t('folder')}</dt><dd><bdi>{project.path}</bdi></dd></dl>
      <p>{t('executionLocal')}</p>
    </>} />;
}
