import { useEffect, useId, useState } from 'react';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import type { TeamCoordinationGroup } from '../../shared/team-coordination';
import type { TeamRunGate } from '../../shared/team-run-gate';
import { teamHandoffExcerpt, type TeamHandoffPreview as Preview } from '../../shared/team-handoff-preview';
import { useTeamWorkText, type TeamWorkPhrase } from './team-work-phrases-language';
import './team-handoff-preview.css';

type Props = {
  workspaceId: string; projectId: string; cardId: string; expectedMemberId: string;
  gate: TeamRunGate; group: TeamCoordinationGroup | null;
  onOpenCard?: (id: string) => void;
};

const missing = {
  missing: 'Für diesen Vorgänger ist keine aktuelle Notiz belegt.',
  older: 'Nur Notizen aus früheren Läufen. Sie zählen hier nicht als aktuelle Übergabe.',
  blocked: 'Diese Übergabe wartet auf die Startvoraussetzungen.',
  outside: 'Keine gemeinsame Absprache mit dieser Karte.',
} as const satisfies Record<string, TeamWorkPhrase>;
const details = {
  ready: 'Vorschau der Vorgängernotizen. Beim Start prüft Branchloom die Belege erneut.',
  blocked: 'Mindestens eine Startvoraussetzung fehlt. Die Übergabe ist noch nicht bestätigt.',
  stale: 'Die Absprache ist veraltet. Prüft zuerst die beteiligten Karten.',
  unbound: 'Für eine Übergabe brauchen die Karten eine gemeinsame Absprache.',
  idle: 'Für diese Karte sind keine Vorgänger eingetragen.',
} as const satisfies Record<string, TeamWorkPhrase>;
const mismatch = 'Der Stand hat sich geändert. Aktualisiere das Team-Memory.';

// The server returns references only. Never substitute another note or the newest
// message on a card when revisions, dependencies or run evidence have changed.
function matchPreview(view: Preview, { projectId, cardId, gate, group }: Props) {
  const messages = group?.messages ?? [];
  if (view.projectId !== projectId || view.cardId !== cardId || view.groupId !== (group?.id ?? null)
    || view.groupRevision !== (group?.revision ?? null) || view.messageCount !== messages.length
    || view.lastMessageId !== (messages.at(-1)?.id ?? null) || gate.cardId !== cardId
    || view.entries.length !== gate.dependencies.length || (view.state === 'ready' && (!gate.canStart || !group || group.stale
      || !group.cards.some(c => c.id === cardId) || group.cards.some(c => !c.active || c.changed))))
    return null;
  const notes = new Map<string, string>();
  for (const entry of view.entries) {
    const dependency = gate.dependencies.find(d => d.prerequisiteCardId === entry.cardId);
    if (!dependency) return null;
    if (entry.status !== 'current') continue;
    const note = messages.find(message => message.id === entry.messageId);
    if (view.state !== 'ready' || !note || note.kind !== 'note' || note.cardId !== entry.cardId
      || note.createdAt !== entry.createdAt || entry.runId !== dependency.runId
      || (entry.runId !== null && note.runId !== entry.runId) || dependency.status === 'blocked'
      || !group?.cards.some(c => c.id === entry.cardId && !c.changed)) return null;
    const excerpt = teamHandoffExcerpt(note.text, entry.limit);
    if (entry.characters !== excerpt.length) return null;
    notes.set(entry.messageId, excerpt);
  }
  return notes;
}

function SelectedHandoff(props: Props) {
  const t = useTeamWorkText();
  const { workspaceId, projectId, cardId, expectedMemberId, group, onOpenCard } = props;
  const [view, setView] = useState<Preview | null>(null);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    let pending = false;
    const read = async () => {
      if (!active || pending || document.hidden) return;
      pending = true;
      try {
        const response = await window.studio.teamHandoffPreview({ workspaceId, projectId, cardId, expectedMemberId });
        if (active) { setView(response); setFailed(false); }
      } catch {
        if (active) { setView(null); setFailed(true); }
      } finally { pending = false; }
    };
    void read();
    const timer = window.setInterval(read, 15_000);
    document.addEventListener('visibilitychange', read);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', read); };
  }, [workspaceId, projectId, cardId, expectedMemberId, refresh]);
  if (!view && !failed) return <p role="status">{t('Übergabe wird geprüft …')}</p>;
  const notes = view && matchPreview(view, props);
  if (!view || !notes) return <div className="team-handoff-error" role="status">
    {failed ? t('Die Übergabe ist gerade nicht verfügbar. Prüfe Verbindung, Zugriff und Serverversion.') : t(mismatch)}
    {' '}<button type="button" className="text-button" onClick={() => {
      setRefresh(value => value + 1); setView(null); setFailed(false);
    }}>{t('Erneut prüfen')}</button>
  </div>;
  return <>
    <p>{t(details[view.state])}</p>
    <ul>{view.entries.map(entry => {
      const source = group?.cards.find(c => c.id === entry.cardId);
      const label = <>#{entry.cardId.slice(0, 6)}{source && <> · <bdi>{source.active ? source.title : t('Karte entfernt')}</bdi></>}</>;
      return <li key={entry.cardId}>
        {onOpenCard && source?.active ? <button className="team-handoff-card text-button" type="button"
          onClick={() => onOpenCard(entry.cardId)}>{label} <ArrowUpRight size={13} aria-hidden="true" /></button> : <strong>{label}</strong>}
        {entry.status === 'current' ? <>
          <small>{entry.runId ? t('Lauf #{0}', entry.runId.slice(0, 8)) : t('Lokaler Beleg')} · <time dateTime={entry.createdAt}>
            {t.date(entry.createdAt, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</time>
            {group!.messages.find(m => m.id === entry.messageId)!.text.length > entry.limit && ` · ${t('Ausschnitt')}`}</small>
          <p className="team-handoff-text">{notes.get(entry.messageId)}</p>
        </> : <p>{t(missing[entry.status])}</p>}
      </li>;
    })}</ul>
  </>;
}

export function TeamHandoffPreview(props: Props) {
  const { workspaceId, projectId, cardId, expectedMemberId, gate } = props;
  if (!window.studio.teamHandoffPreview || gate.cardId !== cardId || !gate.dependencies.length) return null;
  return <HandoffDisclosure key={[workspaceId, projectId, cardId, expectedMemberId].join('/')} {...props} />;
}

function HandoffDisclosure(props: Props) {
  const t = useTeamWorkText();
  const [open, setOpen] = useState(false);
  const id = useId();
  const { gate, group } = props;
  const key = JSON.stringify([gate, group?.id, group?.revision,
    group?.stale, group?.messages.length, group?.messages.at(-1)?.id]);
  return <section className="team-handoff">
    <button className="team-handoff-toggle" type="button" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(current => !current)}>
      <ChevronRight size={15} aria-hidden="true" />{t('Übergabe für den nächsten Lauf')}
      <small>{t('{0} Vorgänger', gate.dependencies.length)}</small>
    </button>
    {open && <div id={id}><SelectedHandoff key={key} {...props} /></div>}
  </section>;
}
