import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ManageOwnerCopy, TeamCopyRecipient } from '../../shared/team-agent-setup';
import { failureText } from '../failure-text';
import { useUiLanguage } from '../ui-language';
import { useTeamCopyText } from './team-copy-language';
import { teamPeopleText } from './team-people-language';
import { correctionObstacle, useTeamResultText } from './team-result-language';
import './team-copy-recipients.css';

type Scope = Pick<ManageOwnerCopy, 'workspaceId' | 'projectId' | 'expectedMemberId' | 'transferId' | 'expectedRevision' | 'commit'>;
type Problem = { write: boolean; obstacle: ReturnType<typeof correctionObstacle> };

function checkMembers(list: TeamCopyRecipient[], owner: string) {
  const ids = new Set<string>();
  if (!Array.isArray(list)) throw Error();
  for (const member of list) {
    if (!member || typeof member.memberId !== 'string' || !member.memberId.trim() || member.memberId === owner ||
        ids.has(member.memberId) || typeof member.name !== 'string' || !member.name.trim() ||
        typeof member.token !== 'string' || !member.token.trim() ||
        (member.grantId !== null && (typeof member.grantId !== 'string' || !member.grantId.trim()))) throw Error();
    ids.add(member.memberId);
  }
}

// Only duplicate display names need an extra cue. Use the same one in the confirmation.
function recipientNames(list: TeamCopyRecipient[]) {
  const names = new Map<string, number>(), tails = new Set<string>(), repeated = new Set<string>();
  const key = (name: string) => name.trim().normalize('NFKC').toLowerCase();
  for (const { memberId, name } of list) {
    const tail = memberId.slice(-8);
    if (tails.has(tail)) repeated.add(tail);
    tails.add(tail);
    names.set(key(name), (names.get(key(name)) ?? 0) + 1);
  }
  return ({ memberId, name }: TeamCopyRecipient) => {
    const tail = memberId.slice(-8);
    return <bdi>{name}{names.get(key(name)) !== 1 && <> · <code>{repeated.has(tail) ? memberId : tail}</code></>}</bdi>;
  };
}

/** The parent keys this panel by account, project, folder and exact approved transfer. */
export function TeamCopyRecipients({ scope, canShare }: { scope: Scope; canShare: boolean }) {
  const t = useTeamCopyText(), common = teamPeopleText[useUiLanguage()], result = useTeamResultText();
  const listId = useId();
  const [members, setMembers] = useState<TeamCopyRecipient[]>();
  const [choice, setChoice] = useState<TeamCopyRecipient>();
  const [problem, setProblem] = useState<Problem>();
  const [busy, setBusy] = useState(false), [ready, setReady] = useState(false);
  const mounted = useRef(false), pending = useRef(false);
  const focus = useRef<HTMLButtonElement>(null), origin = useRef<Element | null>(null);
  const [backTo, setBackTo] = useState<string>();
  const open = !!members || !!problem || busy;
  const name = recipientNames(members ?? []);
  const visible = canShare ? members : members?.filter(item => item.grantId !== null);
  const focusId = visible?.find(item => item.memberId === backTo)?.memberId ?? visible?.[0]?.memberId;

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!choice) return;
    const timeout = window.setTimeout(() => setReady(true), 400);
    return () => window.clearTimeout(timeout);
  }, [choice]);
  useLayoutEffect(() => {
    if (busy || (choice && !ready) || !origin.current) return;
    const from = origin.current;
    origin.current = null;
    if (document.activeElement === document.body || document.activeElement === from) focus.current?.focus();
  });

  function select(next?: TeamCopyRecipient) {
    if (pending.current) return;
    origin.current = document.activeElement;
    if (next) setBackTo(next.memberId);
    setReady(false); setChoice(next);
  }
  function back() {
    if (pending.current) return;
    select();
    if (!choice) { setMembers(undefined); setProblem(undefined); setBackTo(undefined); }
  }

  async function request(selected?: TeamCopyRecipient) {
    if (!mounted.current || pending.current || (selected && (selected !== choice || !ready))) return;
    if (selected && !selected.grantId && !canShare) return;
    pending.current = true;
    origin.current = document.activeElement;
    setBusy(true); setProblem(undefined); setChoice(undefined); setReady(false);
    try {
      const response = await window.studio.manageOwnerCopy(selected
        ? { ...scope, action: selected.grantId ? 'revoke' : 'allow', memberId: selected.memberId, token: selected.token, confirmed: true }
        : { ...scope, action: 'list' });
      if (!mounted.current) return;
      const list = response.members;
      checkMembers(list, scope.expectedMemberId);
      if (selected) {
        const updated = list.find(member => member.memberId === selected.memberId);
        if (!updated || Boolean(updated.grantId) === Boolean(selected.grantId)) throw Error();
      }
      setMembers(list);
    } catch (reason) {
      // A lost write response is not a reason to repeat it. Re-read the list first.
      if (mounted.current) {
        setMembers(undefined);
        setProblem({ write: !!selected, obstacle: correctionObstacle(failureText(reason)) });
      }
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return <div className="team-copy-recipients" data-open={open} aria-busy={busy}
    onKeyDown={event => {
      if (event.repeat && event.key === 'Enter') event.preventDefault();
      if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); back(); }
    }}
    onClickCapture={event => { if (event.detail > 1) event.stopPropagation(); }}>
    {!open ? <div className="team-agent-options">
      <button type="button" className="secondary-button" ref={focus} onClick={() => void request()}>
        {canShare ? t('Kopie teilen …') : t('Freigaben prüfen …')}
      </button>
    </div> : busy ? <p role="status">{t('Zugriff wird geprüft …')}</p> : <>
      <strong>{common.recoveryVersion} {scope.expectedRevision} · <code>{scope.commit.slice(0, 12)}</code></strong>
      {problem ? <p role="alert" className="inline-error">
        {problem.obstacle ? result(problem.obstacle.text) : problem.write ? t('Die Änderung ist nicht bestätigt. Prüfe die Liste erneut.') : t('Die Empfängerliste ist gerade nicht verfügbar.')}
      </p> : choice ? <>
        <p>{choice.grantId ? t.rich('Zugriff für {0} widerrufen?', name(choice)) : t.rich('Diese Fassung für {0} freigeben?', name(choice))}</p>
        <p>{choice.grantId ? t('Bereits heruntergeladene Kopien bleiben erhalten.') :
          t('Nur diese Fassung wird geteilt, einschließlich aller Änderungen und Commit-Daten wie Name, E-Mail und Nachricht. Spätere Fassungen brauchen eine eigene Freigabe.')}</p>
        {!choice.grantId && <p>{t('Verliert das Mitglied sein Startrecht oder den Zugriff auf den Code, endet die Freigabe. Bereits heruntergeladene Kopien bleiben erhalten.')}</p>}
      </> : <>
        {!canShare && <p>{t('Du kannst Freigaben widerrufen. Für neue Freigaben öffne zuerst diese Fassung auf deinem Gerät.')}</p>}
        {canShare && <p>{visible?.length ? t('Du entscheidest für jedes Mitglied mit Startrecht einzeln. Niemand erhält automatisch eine Kopie.')
          : t('Für diese Fassung stehen keine Empfänger mit Startrecht zur Verfügung.')}</p>}
        {!canShare && !visible?.length && <p role="status">{t('Für diese Fassung gibt es keine aktiven Freigaben.')}</p>}
        {!!visible?.length && <ul>{visible.map((member, index) => <li key={member.memberId}>
          <div id={listId + index}>{name(member)}{member.grantId && <small>{t('Freigegeben')}</small>}</div>
          <div className="team-agent-options">
            <button type="button" className="text-button" aria-describedby={listId + index} ref={member.memberId === focusId ? focus : undefined}
              onClick={() => select(member)}>{member.grantId ? t('Widerrufen …') : t('Freigeben …')}</button>
          </div>
        </li>)}</ul>}
      </>}
      <div className="team-agent-options">
        {choice ? <button type="button" className="primary-button" disabled={!ready} ref={focus}
          onClick={() => void request(choice)}>{choice.grantId ? t('Zugriff widerrufen') : t('Diese Fassung freigeben')}</button>
          : <button type="button" className="secondary-button" ref={!focusId ? focus : undefined}
            onClick={() => void request()}>{problem ? common.retry : common.refresh}</button>}
        <button type="button" className="text-button" onClick={back}>{choice ? common.cancel : common.back}</button>
      </div>
    </>}
  </div>;
}
