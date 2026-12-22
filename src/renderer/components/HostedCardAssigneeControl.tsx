import { useCallback, useEffect, useRef, useState } from 'react';
import { useUiLanguage } from '../ui-language';
import { teamFailure } from '../team-failure';
import { cardFieldLabels } from './team-card-fields-language';
import type { HostedCardAssigneeOptions } from '../../main/team-local-service';

/** Reads host team data without starting a coordinator or granting a new capability. */
export function HostedCardAssigneeControl({ projectId, cardId, assigneeMemberId, updatedAt, onRevision }: {
  projectId: string; cardId: string; assigneeMemberId: string | null;
  updatedAt?: string;
  onRevision?: (revision: number | null) => void;
}) {
  const language = useUiLanguage(), t = cardFieldLabels(language);
  const [options, setOptions] = useState<HostedCardAssigneeOptions | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<{ assigneeMemberId: string | null; mutationId: string } | null>(null);
  const currentOptions = useRef<HostedCardAssigneeOptions | null>(null);
  const currentChoice = useRef('');
  const request = useRef(0);
  const inFlight = useRef(false);
  const busyRef = useRef(false);
  const refresh = useCallback(async () => {
    const id = ++request.current;
    inFlight.current = true;
    try {
      const next = await window.studio.hostedCardAssigneeOptions({ projectId, cardId });
      if (id !== request.current) return;
      const hadDraft = currentChoice.current !== (currentOptions.current?.assigneeMemberId ?? '');
      currentOptions.current = next;
      setOptions(next); setLoaded(true); setError('');
      if (!hadDraft) {
        currentChoice.current = next?.assigneeMemberId ?? '';
        setChoice(currentChoice.current);
      }
    } catch (reason) {
      if (id !== request.current) return;
      // A failed or revoked roster read must not leave the old member name or edit rights visible.
      currentOptions.current = null;
      setOptions(null); setLoaded(true);
      setError(teamFailure(reason, language));
    } finally {
      if (id === request.current) inFlight.current = false;
    }
  }, [projectId, cardId]);
  useEffect(() => {
    request.current += 1; currentOptions.current = null; currentChoice.current = '';
    setOptions(null); setLoaded(false); setChoice(''); setError(''); pending.current = null;
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden && !inFlight.current && !busyRef.current) void refresh();
    }, 5_000);
    return () => { request.current += 1; clearInterval(timer); };
  }, [refresh]);
  // Share the authenticated revision with the owner's title editor. Never reset a pending assignment on a live update.
  const lastUpdate = useRef(updatedAt);
  useEffect(() => {
    if (lastUpdate.current === updatedAt) return;
    lastUpdate.current = updatedAt;
    if (!inFlight.current && !busyRef.current && options) void refresh();
  }, [updatedAt, refresh, options]);
  useEffect(() => { if (loaded) onRevision?.(options?.revision ?? null); }, [loaded, options?.revision, onRevision]);
  const currentId = options ? options.assigneeMemberId : null;
  const currentMember = options?.members.find((member) => member.id === currentId);
  const label = !loaded ? t(assigneeMemberId ? 'assigneeChecking' : 'nobodyAssigned')
    : !options ? t(error || assigneeMemberId ? 'assignmentUnknown' : 'nobodyAssigned')
      : !currentId ? t('nobodyAssigned') : currentMember ? currentMember.displayName : t('assigneeGone');
  const apply = async () => {
    if (!options || busy) return;
    const assigneeMemberId = choice || null;
    if (assigneeMemberId === options.assigneeMemberId) return;
    const mutationId = pending.current?.assigneeMemberId === assigneeMemberId
      ? pending.current.mutationId : crypto.randomUUID();
    pending.current = { assigneeMemberId, mutationId }; busyRef.current = true; setBusy(true); setError('');
    try {
      await window.studio.assignHostedCard({ projectId, cardId, assigneeMemberId,
        expectedRevision: options.revision, mutationId });
      pending.current = null;
      await refresh();
    } catch (reason) {
      setError(teamFailure(reason, language));
    } finally { busyRef.current = false; setBusy(false); }
  };
  return <div className="hosted-card-assignee">
    <span>{label}</span>
    {options ? <div className="team-card-assignee-edit">
      <select aria-label={t('assigneeField')} value={choice} disabled={busy} onChange={(event) => {
        currentChoice.current = event.currentTarget.value;
        setChoice(currentChoice.current); pending.current = null; setError('');
      }}><option value="">{t('nobody')}</option>
        {currentId && !currentMember ? <option value={currentId} disabled>{t('memberGone')}</option> : null}
        {choice && choice !== currentId && !options.members.some((member) => member.id === choice)
          ? <option value={choice} disabled>{t('choiceGone')}</option> : null}
        {options.members.map((member) => <option key={member.id} value={member.id}>{member.displayName}</option>)}
      </select>
      <button type="button" className="text-button" disabled={busy || (choice || null) === options.assigneeMemberId || Boolean(choice && !options.members.some((member) => member.id === choice))}
        onClick={() => void apply()}>{t(busy ? 'saving' : 'assign')}</button>
    </div> : null}
    {error ? <p className="inline-error" role="alert">{error} <button type="button" className="text-button" onClick={() => void refresh()}>{t('reload')}</button></p> : null}
  </div>;
}
