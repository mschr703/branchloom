import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ChevronRight } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_CYCLE, TEAM_ORDER_LOCKED, type TeamRunOrderChange } from '../../shared/team-run-order';
import { useJointText, type JointPhrase } from './joint-phrases-language';
import './team-run-order-editor.css';

type Card = CollaborativeTeamBoard['cards'][number];
type Props = {
  workspaceId: string; projectId: string; memberId: string; card: Card;
  board: CollaborativeTeamBoard; onReload: () => Promise<unknown>;
  initiallyOpen?: boolean;
  offline?: boolean;
  onEditing?: (editing: boolean) => void;
  onSaving?: (saving: boolean) => void;
};
type Selection = { command: TeamRunOrderChange; title: string; parent: string };
const short = (card: Card) => '#' + card.id.slice(0, 6);
const label = (card: Card) => short(card) + ' · ' + card.title;
const busy = (card: Card) => Boolean(card.memberRun || card.runningSince);

export function TeamRunOrderEditor(props: Props) {
  if (typeof window.studio.changeTeamRunOrder !== 'function') return null;
  return <Editor {...props} key={[props.workspaceId, props.projectId, props.memberId, props.card.id].join('/')} />;
}

function Editor({ card, board, workspaceId, projectId, memberId, onReload, initiallyOpen, onEditing, onSaving, offline }: Props) {
  const t = useJointText();
  const [selection, setSelection] = useState<Selection | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<JointPhrase | null>(null);
  const [error, setError] = useState<JointPhrase | null>(null);
  const anchor = useId();
  const select = useRef<HTMLSelectElement>(null);

  useLayoutEffect(() => {
    onEditing?.(Boolean(selection));
    return () => onEditing?.(false);
  }, [Boolean(selection), onEditing]);
  useLayoutEffect(() => {
    onSaving?.(saving);
    return () => onSaving?.(false);
  }, [saving, onSaving]);

  const links = card.runGate?.dependencies ?? [];
  const related = new Set(links.map(d => d.prerequisiteCardId));
  const others = board.cards.filter(other => other.id !== card.id);
  const editable = others.filter(c => links.some(link => link.source === 'manual' && link.prerequisiteCardId === c.id));
  const available = links.length < 8 ? others.filter(c => !related.has(c.id)) : [];
  const lock = !!offline || board.projectPauseState !== 'active' || board.queueState === 'running' || busy(card);
  const current = others.find(c => c.id === selection?.command.prerequisiteCardId);
  const stale = selection && (!current || current.revision !== selection.command.expectedPrerequisiteRevision
    || card.revision !== selection.command.expectedChildRevision || current.title !== selection.parent
    || card.title !== selection.title || related.has(current.id) !== (selection.command.action === 'remove'));
  const close = () => { setSelection(null); setError(null); select.current?.focus(); };

  function choose(action: 'add' | 'remove', other?: Card) {
    setError(null); setNotice(null);
    setSelection(other ? { command: { action, confirmed: true, workspaceId, projectId, expectedMemberId: memberId,
      childCardId: card.id, prerequisiteCardId: other.id, expectedChildRevision: card.revision,
      expectedPrerequisiteRevision: other.revision, mutationId: crypto.randomUUID() }, title: card.title, parent: other.title } : null);
  }

  async function save() {
    if (!selection || !current || stale || lock || saving || busy(current)) return;
    setSaving(true); setError(null); setNotice(null);
    try {
      await window.studio.changeTeamRunOrder(selection.command);
      setSelection(null);
      setNotice(selection.command.action === 'add' ? 'Vorgänger festgelegt.' : 'Manuelle Verknüpfung gelöst.');
      select.current?.focus();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : '';
      setError(message.includes(TEAM_ORDER_CYCLE) ? 'Das würde einen Kreis erzeugen. Prüfe die Reihenfolge beider Karten.'
        : message.includes(TEAM_ORDER_LOCKED) ? 'Eine Karte ist gerade belegt. Warte, bis der Lauf beendet ist.'
        : message.includes(TEAM_ORDER_CHANGED) ? 'Der Plan hat sich geändert. Prüfe die Reihenfolge erneut.'
        : 'Änderung nicht bestätigt. Lade die Karte neu und prüfe deinen Zugriff.');
    } finally {
      try { await onReload(); } catch { setError('Der aktuelle Plan konnte nicht geladen werden. Öffne das Board erneut.'); }
      setSaving(false);
    }
  }

  if (!others.length || card.completedAt) return null;
  return <details className="team-order-editor" open={initiallyOpen}>
    <summary><ChevronRight size={14} aria-hidden="true" />{t('Reihenfolge ändern')}</summary>
    {lock && <p>{t('Die Reihenfolge lässt sich ändern, wenn beide Karten frei sind und das Projekt aktiv ist.')}</p>}
    {available.length > 0 && <label htmlFor={anchor}>{t('Diese Karte wartet auf')}
      <select id={anchor} ref={select} disabled={lock || saving} value={selection?.command.action === 'add' ? current?.id ?? '' : ''}
        onChange={event => choose('add', available.find(c => c.id === event.target.value))}>
        <option value="">{t('Vorgänger auswählen …')}</option>
        {available.map(c => <option value={c.id} key={c.id} disabled={busy(c)}>{label(c)}</option>)}
      </select>
    </label>}
    {board.truncated && <p>{t('Die Auswahl enthält den geladenen Ausschnitt des Boards.')}</p>}
    {links.length >= 8 && <p>{t('Es sind bereits acht Vorgänger hinterlegt.')}</p>}
    {!selection && editable.map(c => <button key={c.id} type="button" className="text-button" disabled={saving || lock || busy(c)}
      onClick={() => choose('remove', c)}>{t('Vorgänger {0} lösen …', label(c))}</button>)}
    {links.some(d => d.source !== 'manual') && <p>{t('Verknüpfungen aus Vorlagen, dem Whiteboard und Teilaufgaben bleiben erhalten.')}</p>}
    {selection && <div>
      <div className="team-order-direction"><bdi>{selection.parent}</bdi>
        <span><ArrowDown size={14} aria-hidden="true" /> {selection.command.action === 'add' ? t('danach') : t('Verknüpfung lösen')}</span>
        <bdi>{selection.title}</bdi></div>
      {stale ? <p role="alert">{t('Der Plan hat sich geändert. Wähle den Vorgänger erneut.')}</p> :
        <p>{selection.command.action === 'add' ? t('Der Agent dieser Karte wartet auf einen bestätigten Abschluss des Vorgängers.')
          : t('Die manuelle Voraussetzung entfällt. Andere Abhängigkeiten gelten weiter.')} {t('Die Änderung startet keinen Agenten und kopiert keine Dateien.')}</p>}
      <div className="team-order-actions">
        <button type="button" className="secondary-button small" disabled={saving || lock || !!stale || !current || busy(current)}
          onClick={() => void save()}>{selection.command.action === 'add' ? t('Reihenfolge bestätigen') : t('Verknüpfung lösen')}</button>
        <button type="button" className="text-button" disabled={saving} onClick={close}>{t('Abbrechen')}</button>
      </div>
    </div>}
    {error && <p role="alert">{t(error)}</p>}
    {notice && <p role="status">{t(notice)}</p>}
  </details>;
}
