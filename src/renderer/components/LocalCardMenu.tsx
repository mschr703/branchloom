import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Archive, BookOpen, Clock3, Copy, FolderOpen, MoreHorizontal, RotateCcw, Terminal, Trash2 } from 'lucide-react';
import type { HostedTeamMemberActivity } from '../../main/team-local-service';
import type { Card, ProjectSnapshot } from '../../shared/types';
import { boardLabels } from '../board-language';
import { trashBoardCard, type TrashChange } from '../card-trash-source';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { cardPanelCopy } from './card-panel-language';
import { canChangeReferences, CardReferenceDialog, type ReferenceAction } from './CardReference';
import { referenceText } from './card-reference-language';
import { CardWaitsDialog } from './CardWaits';
import { cardWaitsText } from './card-waits-language';
import { TrashChangeDialog, trashDone } from './CardTrash';
import { localArchiveText } from './local-archive-language';
import type { Mutate } from './shared';

export interface LocalCardCommands {
  snapshot: ProjectSnapshot;
  activity: HostedTeamMemberActivity | null;
  language: LanguagePreference;
  mutate: Mutate;
  bulk: boolean;
  onOpenSession: (id: string) => void;
  onAnnounce: (message: string) => void;
  onNotice: (message: string) => void;
  /** The team server saved a change. The board reads the project again. */
  onTeamChange: () => void;
}

export function archiveTarget(card: Card, snapshot: ProjectSnapshot) {
  const { projectId, columnId, title, updatedAt, archivedAt } = card;
  const team = snapshot.team;
  return { projectId, columnId, title, updatedAt, archivedAt,
    team: team ? { workspaceId: team.workspaceId, revision: team.revisions[card.id]! } : null };
}

/** Kanban supplies movement commands. Both views use the same local archive and session actions. */
export function LocalCardMenu({ card, commands, disabled, children }: {
  card: Card; commands: LocalCardCommands; disabled?: boolean;
  children?: (dismiss: () => void) => ReactNode;
}) {
  const { snapshot, language, activity, onAnnounce } = commands;
  const t = boardLabels(language);
  const a = localArchiveText[language];
  const panel = cardPanelCopy[language];
  const [menu, setMenu] = useState<{ position: CSSProperties; expected: ReturnType<typeof archiveTarget> }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reference, setReference] = useState<ReferenceAction>();
  const [trash, setTrash] = useState<TrashChange>();
  const [waits, setWaits] = useState(false);
  const trashChange = trashBoardCard(commands.mutate, snapshot, card, activity?.ownerMemberId);
  const referenceAction = snapshot.references?.includes(card.id) ? 'restore' : 'convert';
  const anchor = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const close = () => { setMenu(undefined); requestAnimationFrame(() => anchor.current?.focus()); };

  useEffect(() => {
    if (!menu) return;
    if (disabled) { setMenu(undefined); return; }
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && (popover.current?.contains(event.target) || anchor.current?.contains(event.target))) return;
      setMenu(undefined);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    popover.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [menu, disabled]);

  function toggle() {
    if (menu) { close(); return; }
    const rect = anchor.current!.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom;
    const down = below >= 313 || below >= rect.top;
    setError('');
    setMenu({ expected: archiveTarget(card, snapshot), position: {
      ...(down ? { top: rect.bottom + 5 } : { bottom: window.innerHeight - rect.top + 5 }),
      maxHeight: Math.min(300, (down ? below : rect.top) - 13),
      left: Math.max(8, Math.min(rect.right - 220, window.innerWidth - 228)),
    } });
  }

  async function localAction(action: 'copy' | 'worktree') {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const target = { projectId: snapshot.project.id, cardId: card.id };
      if (action === 'copy') await window.studio.copyCardId(target);
      else await window.studio.openCardWorktree(target);
      onAnnounce(t(action === 'copy' ? 'copied' : 'worktreeOpened', card.title));
      close();
    } catch (reason) {
      setError(t(action === 'copy' ? 'copyError' : 'worktreeFailed', shownFailure(language, reason)));
    } finally { setBusy(false); }
  }

  const sessions = menu ? snapshot.sessions.filter(session => session.cardId === card.id) : [];
  function archiveLock() {
    if (!menu) return;
    if (snapshot.project.id !== card.projectId || JSON.stringify(menu.expected) !== JSON.stringify(archiveTarget(card, snapshot))) return a.stale;
    if (snapshot.team && (!activity?.ownerMemberId || !Number.isSafeInteger(menu.expected.team?.revision))) return a.owner;
    if (snapshot.queue?.state === 'running') return a.queue;
    if (sessions.some(session => session.state === 'running') || activity?.runs.some(run => run.cardId === card.id) ||
      snapshot.workflows.some(workflow => (workflow.state === 'running' || (snapshot.team && workflow.state === 'paused')) &&
        workflow.cardIds.includes(card.id))) return a.busy;
  }
  const locked = archiveLock();
  async function changeArchive() {
    if (!menu || busy || disabled || commands.bulk || locked) return;
    const archived = !card.archivedAt;
    const question = (archived ? panel.archiveQuestion : a.restore).replace('{title}', () => card.title);
    if (!window.confirm(question + (snapshot.team ? '\n\n' + a.team : ''))) return;
    setBusy(true); setError(''); commands.onNotice('');
    try {
      const result = await commands.mutate(() => window.studio.setCardArchived({ id: card.id, archived, expected: menu.expected }));
      if (result?.id !== card.id || result.projectId !== snapshot.project.id || Boolean(result.archivedAt) !== archived) {
        setError(a.failed);
        return;
      }
      commands.onNotice(archived ? t('archivedOne') : a.restored);
      close();
    } catch { setError(a.failed); }
    finally { setBusy(false); }
  }
  const label = t('quick', card.title);
  const id = 'card-actions-' + card.id;
  return <>
    <button ref={anchor} className="card-quick-trigger" type="button" disabled={disabled || busy} aria-label={label}
      aria-expanded={!!menu} aria-controls={menu ? id : undefined} onClick={toggle}
      onKeyDown={event => { if (menu && event.key === 'Escape') { event.preventDefault(); close(); } }}>
      <MoreHorizontal size={18} aria-hidden="true" />
    </button>
    {menu && createPortal(<div ref={popover} className="card-quick-actions card-quick-popover" id={id} role="group"
      style={menu.position} aria-label={label}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}>
      {children?.(() => setMenu(undefined))}
      {!!sessions.length && <button type="button" onClick={() => { setMenu(undefined); anchor.current?.focus(); commands.onOpenSession(card.id); }}>
        <Terminal size={15} aria-hidden="true" /> {t('session')}</button>}
      {sessions.some(session => session.worktreePath) && <button type="button" disabled={busy} onClick={() => void localAction('worktree')}>
        <FolderOpen size={15} aria-hidden="true" /> {t('openWorktree')}</button>}
      <button type="button" disabled={busy} onClick={() => void localAction('copy')}><Copy size={15} aria-hidden="true" /> {t('copyId')}</button>
      {!commands.bulk && !card.archivedAt && <button type="button" aria-haspopup="dialog" onClick={() => { setMenu(undefined); setWaits(true); }}>
        <Clock3 size={15} aria-hidden /> {cardWaitsText.text(language, 'Wartet auf …')}</button>}
      {!commands.bulk && <button type="button" disabled={busy || !!locked} aria-describedby={locked ? id + '-lock' : undefined}
        onClick={() => void changeArchive()}>{card.archivedAt ? <RotateCcw size={15} aria-hidden /> : <Archive size={15} aria-hidden />}
        {card.archivedAt ? panel.restore : panel.archive}</button>}
      {canChangeReferences(snapshot, activity?.ownerMemberId) && !commands.bulk && !card.archivedAt && <button type="button" disabled={busy} aria-haspopup="dialog"
        onClick={() => { setMenu(undefined); commands.onNotice(''); setReference(referenceAction); }}>
        <BookOpen size={15} aria-hidden />{referenceText(language)(referenceAction)} …</button>}
      {trashChange && !commands.bulk && <button type="button" disabled={busy || !!locked} aria-describedby={locked ? id + '-lock' : undefined}
        aria-haspopup="dialog" onClick={() => { setMenu(undefined); anchor.current?.focus(); commands.onNotice(''); setTrash(trashChange); }}>
        <Trash2 size={15} aria-hidden />{panel.deleteCard}</button>}
      {locked && !commands.bulk && <p className="local-archive-lock" role="status" id={id + '-lock'}>{locked}</p>}
      {error && <p className="card-quick-error" role="alert">{error}</p>}
    </div>, document.body)}
    {reference && <CardReferenceDialog snapshot={snapshot} cardIds={[card.id]} action={reference} language={language}
      ownerMemberId={activity?.ownerMemberId} onTeamChange={commands.onTeamChange}
      mutate={commands.mutate} onDone={commands.onNotice} dismiss={() => { setReference(undefined); anchor.current?.focus(); }} />}
    {waits && <CardWaitsDialog language={language} snapshot={snapshot} card={card} mutate={commands.mutate}
      onClose={() => setWaits(false)} returnTo={() => anchor.current} />}
    {trash && <TrashChangeDialog change={trash} language={language} team={!!snapshot.team}
      close={stale => { setTrash(undefined); if (stale && snapshot.team) commands.onTeamChange(); }}
      done={() => { setTrash(undefined); commands.onNotice(trashDone('trash', language)); if (snapshot.team) commands.onTeamChange(); }} />}
  </>;
}
