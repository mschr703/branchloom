import { File, Folder, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { CARD_PATHS, validProjectPath } from '../../shared/team-agent-context';
import { failureText } from '../failure-text';
import { teamFailure } from '../team-failure';
import { useCardChoice } from '../use-card-choice';
import { useAgentContextText } from './agent-context-language';
import { cardFieldLabels } from './team-card-fields-language';
import './agent-context-part.css';

/** What a person types on any device, as every device can look it up. */
const plainPath = (value: string): string => value.trim().replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');

interface Scope { workspaceId: string; projectId: string; expectedMemberId: string }
interface Read { revision: number; paths: string[]; commit?: string }

/** The files and folders of a card in a hosted project. The team server has no files, so this device looks a new one up in the own project folder. */
export function TeamCardPaths({ workspaceId, projectId, expectedMemberId, card, canManageTask, offline = false, onReload }: Scope & {
  card: { id: string; revision: number }; canManageTask: boolean; /** The team server does not answer. What somebody started stays, saving waits. */ offline?: boolean; onReload: () => Promise<void>;
}) {
  const t = useAgentContextText(), field = cardFieldLabels(t.language);
  const [read, setRead] = useState<Read | null>(null), [unread, setUnread] = useState(false), [round, setRound] = useState(0);
  const [typed, setTyped] = useState<string | null>(null), [looking, setLooking] = useState(false), [problem, setProblem] = useState(''), [unchecked, setUnchecked] = useState<string[]>([]);
  useEffect(() => {
    if (offline) return;
    let live = true;
    window.studio.teamCardBrief({ workspaceId, projectId, expectedMemberId, cardId: card.id, expectedRevision: card.revision, withTask: true }).then((brief) => {
      if (!live) return;
      setUnread(false);
      setRead(brief?.task ? { revision: brief.revision, paths: brief.task.references?.entries ?? [], commit: brief.base } : null);
    }, () => { if (live) setUnread(true); });
    return () => { live = false; };
  }, [workspaceId, projectId, expectedMemberId, card.id, card.revision, round, offline]);
  const draft = useCardChoice({ cardId: card.id, revision: read?.revision ?? card.revision, current: JSON.stringify(read?.paths ?? []), reload: onReload,
    send: (value, request) => window.studio.setTeamCardPaths({ workspaceId, projectId, expectedMemberId, cardId: card.id, paths: JSON.parse(value) as string[], ...request }) });

  if (unread) return <section className="team-card-assignee team-card-paths" aria-label={t('Dateien und Ordner für Agenten')}>
    <p className="inline-error" role="alert">{t('Die Dateien und Ordner dieser Karte konnten nicht geladen werden.')}{' '}
      <button type="button" className="text-button" disabled={offline} onClick={() => setRound((value) => value + 1)}>{t('Erneut laden')}</button></p>
  </section>;
  const paths = JSON.parse(draft.value) as string[];
  if (!read || (!paths.length && !canManageTask)) return null;

  async function add(event: FormEvent) {
    event.preventDefault();
    const path = plainPath(typed ?? '');
    if (looking || offline || !path) return;
    if (!validProjectPath(path)) return setProblem(t('Bitte einen Pfad innerhalb des Projekts angeben, zum Beispiel docs/plan.md.'));
    setLooking(true); setProblem('');
    try {
      const found = await window.studio.checkTeamProjectPath({ workspaceId, projectId, expectedMemberId, path, commit: read!.commit });
      if (!found.path) return setProblem(t('„{0}“ gibt es in dem Stand nicht, mit dem Agenten hier starten.', path));
      if (paths.includes(found.path)) return setProblem(t('„{0}“ steht schon in der Liste.', found.path));
      draft.choose(JSON.stringify([...paths, found.path]));
      if (!found.checked) setUnchecked((list) => [...list, found.path!]);
      setTyped(null);
    } catch (reason) { setProblem(teamFailure(failureText(reason), t.language)); }
    finally { setLooking(false); }
  }
  const change = (next: string[]) => { setProblem(''); draft.choose(JSON.stringify(next)); };
  const doubt = unchecked.filter((path) => draft.pending && paths.includes(path) && !read.paths.includes(path));

  return <section className="team-card-assignee team-card-paths" aria-label={t('Dateien und Ordner für Agenten')}>
    {paths.length > 0 && <>
      <h4>{t('Dateien und Ordner für Agenten')}</h4>
      <p className="field-help">{t('Agenten bekommen nur die Pfade und sehen dort bei Bedarf zuerst nach.')}</p>
      <ul>{paths.map((path) => <li key={path}>
        {path.endsWith('/') ? <Folder size={14} aria-hidden="true" /> : <File size={14} aria-hidden="true" />}<code>{path}</code>
        {canManageTask && <button type="button" className="icon-button" disabled={draft.busy} aria-label={t('„{0}“ entfernen', path)} title={t('Entfernen')}
          onClick={() => change(paths.filter((item) => item !== path))}><X size={14} aria-hidden="true" /></button>}
      </li>)}</ul>
    </>}
    {doubt.map((path) => <p key={path} className="field-help">{t('„{0}“ konnte auf diesem Gerät nicht geprüft werden. Agenten bekommen es nur, wenn es in ihrem Stand liegt.', path)}</p>)}
    {canManageTask && paths.length < CARD_PATHS && (typed === null
      ? <button type="button" className="text-button" disabled={draft.busy} onClick={() => setTyped('')}>{t('Datei oder Ordner hinzufügen')}</button>
      : <form onSubmit={(event) => void add(event)}>
        <label className="field-label">{t('Pfad im Projekt')}<input autoFocus value={typed} maxLength={301} placeholder="docs/plan.md" spellCheck={false} disabled={looking || draft.busy} onChange={(event) => { setTyped(event.target.value); setProblem(''); }} /></label>
        <button type="submit" className="secondary-button small" disabled={looking || offline || draft.busy || !typed.trim()}>{t('Hinzufügen')}</button>
        <button type="button" className="text-button" onClick={() => { setTyped(null); setProblem(''); }}>{t('Abbrechen')}</button>
      </form>)}
    {problem && <p className="inline-error" role="alert">{problem}</p>}
    {draft.moved && <p className="inline-note" role="status">{field('planChanged')}</p>}
    {draft.pending && <div className="team-card-paths-save">
      <button type="button" className="secondary-button small" disabled={offline || draft.busy} onClick={() => void draft.apply()}>{draft.busy ? field('saving') : draft.uncertain ? field('resend') : t('Für alle speichern')}</button>
      <button type="button" className="text-button" disabled={draft.busy} onClick={() => change(read.paths)}>{t('Verwerfen')}</button>
    </div>}
    {draft.problem && <p className="inline-error" role="alert">{teamFailure(draft.problem, t.language)}{' '}
      <button type="button" className="text-button" onClick={() => void draft.refresh()}>{field('reload')}</button></p>}
  </section>;
}
