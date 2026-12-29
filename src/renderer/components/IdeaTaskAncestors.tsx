import type { TaskAncestor } from '../../shared/idea-task-ancestors';
import { taskTitleKey, type TaskNode } from '../../shared/idea-task-plan';
import type { StarterCard } from '../../shared/starter-pack';
import { validManagerId as uuid } from '../../shared/team-manager-check-validation';
import { useUiLanguage } from '../ui-language';
import { ancestorText } from './idea-task-ancestors-language';
import { taskText } from './idea-task-language';
import './idea-task-ancestors.css';

type Predecessor = { name: string; previous?: string; issue?: 'unknown' | 'unavailable' | 'conflict' };
type Existing = NonNullable<StarterCard['existing']>;
const origin = (item: TaskAncestor) => item.transferId + '/' + item.key;

/** Only review selected children. A partial set of dependencies is never a usable submission. */
export function taskAncestors(active: readonly TaskNode[], ancestors: readonly TaskAncestor[] = []) {
  const tasks = active.filter(task => !task.later);
  const byChild = new Map(tasks.map(task => [task.key, [] as TaskAncestor[]]));
  const signatures = new Map<string, string>(), conflicts = new Set<string>();
  const names = new Map<string, Set<string>>();
  for (const item of ancestors) {
    const group = byChild.get(item.child);
    if (!group) continue;
    const source = origin(item);
    if (group.some(row => origin(row) === source)) conflicts.add(source);
    group.push(item);
    if (!uuid(item.cardId)) continue;
    const stamp = JSON.stringify([source, item.title, item.cardId, item.currentTitle, item.revision]);
    for (const id of [source, item.cardId.toLowerCase()]) {
      if (signatures.has(id) && signatures.get(id) !== stamp) conflicts.add(id);
      signatures.set(id, stamp);
    }
    if (item.currentTitle) {
      const title = taskTitleKey(item.currentTitle), ids = names.get(title) ?? new Set<string>();
      ids.add(item.cardId);
      names.set(title, ids);
    }
  }

  const existing = new Map<string, Existing>();
  const rows = tasks.flatMap(task => {
    const group = byChild.get(task.key)!;
    if (!group.length) return [];
    const links: Existing = [];
    const parents = group.map((item): Predecessor => {
      const { title, transferId, key, cardId, revision, currentTitle } = item;
      if (!uuid(transferId) || !/^[a-zA-Z0-9_-]{1,40}$/.test(key) || !title.trim() || !uuid(cardId)) return { name: title, issue: 'unknown' };
      if (!currentTitle?.trim() || revision === undefined || !Number.isSafeInteger(revision) || revision < 0)
        return { name: title, issue: 'unavailable' };
      if (conflicts.has(origin(item)) || conflicts.has(cardId.toLowerCase()))
        return { name: title, issue: 'conflict' };
      links.push({ cardId, revision });
      const ids = names.get(taskTitleKey(currentTitle))!;
      const prefix = cardId.slice(0, 6);
      const suffix = [...ids].some(id => id !== cardId && id.startsWith(prefix)) ? cardId : prefix;
      const name = ids.size === 1 ? currentTitle : currentTitle + ' · #' + suffix;
      return { name, ...(title !== currentTitle && { previous: title }) };
    });
    const overflow = group.length + task.after.length > 8;
    if (!overflow && links.length === group.length) existing.set(task.key, links);
    return [{ key: task.key, title: task.title, parents, overflow }];
  });
  const valid = rows.length === existing.size;
  if (!valid) existing.clear();
  return { rows, valid, existing };
}

export function IdeaTaskAncestors({ review }: { review: ReturnType<typeof taskAncestors> }) {
  const language = useUiLanguage(), t = ancestorText(language), waits = taskText(language)('waits');
  const { rows, valid } = review;
  if (!rows.length) return null;
  const renamed = rows.some(row => row.parents.some(item => item.previous));
  return <details className="itp-ancestors" open={!valid || renamed || rows.length <= 2}>
    <summary>{t('title')}
      {!valid ? <span role="alert">{t('blocked')}</span> : renamed && <span>{t('renamed')}</span>}
    </summary>
    <div role="region" aria-label={t('title')} tabIndex={0}>
      <dl>{rows.map((row, i) => <div key={row.key + '/' + i}>
        <dt><bdi>{row.title}</bdi> · {waits}</dt>
        {row.parents.map((item, j) => <dd key={j}>
          <bdi>{item.name}</bdi>
          {item.previous && <small>{t('previous')} · <bdi>{item.previous}</bdi></small>}
          {item.issue && <strong> · {t(item.issue)}</strong>}
        </dd>)}
        {row.overflow && <dd><strong>{t('overflow')}</strong></dd>}
      </div>)}</dl>
    </div>
  </details>;
}
