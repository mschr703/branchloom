import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import * as Y from 'yjs';
import type { TeamProjectMember } from '../../main/team-remote-client';
import { projectMemberColor } from '../../shared/team-member-color';
import type { LanguagePreference } from '../language';
import { useUiLanguage } from '../ui-language';
import { teamFailure } from '../team-failure';
import { isTransportOutage } from '../failure-text';
import { detailCopy } from './TeamCardBrief';
import { draftLabels, type DraftText } from './team-draft-language';
import './team-workspace-view.css';
import './team-member-color.css';

type PendingUpdate = { mutationId: string; update: string };
type PresentMember = { memberId: string; displayName: string; editing?: true };
// The coordinator sends presence every five seconds, independently of draft reads and saves.
const editingTimeoutMs = 10_000;
const presenceTimeoutMs = 15_000;
type SelectionAnchor = { doc: Y.Doc; start: Y.RelativePosition; end: Y.RelativePosition;
  direction: HTMLTextAreaElement['selectionDirection'] };
type CompositionDraft = { doc: Y.Doc; original: string };
type VisibleDraft = { doc: Y.Doc; text: string };
/** Problems the editor words itself. Anything else is the exact message of a failed request. */
type DraftProblem = '' | { key: DraftText } | { message: string };
export type SharedDraftState = { text: string; ready: boolean; saved: boolean };
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

function changedText(previous: string, value: string): { start: number; end: number; inserted: string } {
  let start = 0;
  while (start < previous.length && start < value.length && previous[start] === value[start]) start++;
  let suffix = 0;
  while (suffix < previous.length - start && suffix < value.length - start &&
    previous[previous.length - 1 - suffix] === value[value.length - 1 - suffix]) suffix++;
  return { start, end: previous.length - suffix, inserted: value.slice(start, value.length - suffix) };
}

/** The same start in the same draft gets the same ID. Two people who begin at once then share one text instead of doubling it. */
function startId(state: Uint8Array, value: string): number {
  let hash = 0x811c9dc5;
  for (const byte of [...state, ...new TextEncoder().encode(value)]) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash;
}

/** Collaborative text is still a proposal; this editor never changes the accepted card. */
export function TeamCardDraftEditor({ workspaceId, projectId, cardId, cardTitle, canEdit, onCardChanged, projectMembers, ownMemberId, language,
  embedded, collapsed, start, onState, children }: {
  ownMemberId?: string; language?: LanguagePreference;
  /** Part of a card that already names its people and its description. */
  embedded?: boolean;
  /** Hides the text field. Connection problems and people who edit stay visible. */
  collapsed?: boolean;
  /** A new token focuses the field and fills an empty draft with this text first. */
  start?: { token: number; text: string };
  onState?: (state: SharedDraftState) => void;
  children?: ReactNode;
  workspaceId: string; projectId: string; cardId: string; cardTitle: string; canEdit: boolean;
  onCardChanged?: () => void;
  projectMembers?: TeamProjectMember[] | null;
}) {
  const uiLanguage = useUiLanguage();
  const documentRef = useRef<Y.Doc | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const selectionRestoreRef = useRef<SelectionAnchor | null>(null);
  const compositionRef = useRef<CompositionDraft | null>(null);
  const visibleDraftRef = useRef<VisibleDraft | null>(null);
  const conflictRef = useRef(false);
  const canEditRef = useRef(canEdit);
  const ignoreComposedInputRef = useRef<string | null>(null);
  const retrySyncRef = useRef<() => void>(() => undefined);
  const [text, setText] = useState('');
  const [ready, setReady] = useState(false);
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<DraftText>('loading');
  const [members, setMembers] = useState<PresentMember[]>([]);
  const [fallbackMembers, setFallbackMembers] = useState<TeamProjectMember[] | null>(null);
  const [streamStatus, setStreamStatus] = useState<'connecting' | 'live' | 'interrupted'>('connecting');
  const [error, setError] = useState<DraftProblem>('');
  const [accessLost, setAccessLost] = useState(false);
  const [conflictText, setConflictText] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const documentScope = `${workspaceId}:${projectId}:${cardId}:${retryToken}`;
  const visibleScopeRef = useRef(documentScope);

  useEffect(() => {
    if (projectMembers !== undefined || typeof window.studio.teamProjectMembers !== 'function') return;
    let active = true;
    setFallbackMembers(null);
    void window.studio.teamProjectMembers({ workspaceId, projectId })
      .then((roster) => { if (active) setFallbackMembers(roster); })
      .catch(() => { if (active) setFallbackMembers(null); });
    return () => { active = false; };
  }, [workspaceId, projectId, projectMembers]);

  const holdConflict = (value: string, rightsChanged = false) => {
    conflictRef.current = true;
    setConflictText(value);
    setText(value);
    setStatus(rightsChanged ? 'local' : 'conflict');
    setError({ key: rightsChanged ? 'localHint' : 'conflictHint' });
    visibleDraftRef.current?.doc.destroy(); visibleDraftRef.current = null;
  };

  useLayoutEffect(() => {
    if (visibleDraftRef.current && ready && textareaRef.current?.value === text &&
      documentRef.current?.getText('body').toString() === text) {
      visibleDraftRef.current.doc.destroy(); visibleDraftRef.current = null;
    }
  }, [ready, text]);

  useLayoutEffect(() => {
    const anchor = selectionRestoreRef.current;
    if (!anchor || anchor.doc !== documentRef.current) return;
    selectionRestoreRef.current = null;
    const field = textareaRef.current;
    if (!field || document.activeElement !== field || compositionRef.current) return;
    const start = Y.createAbsolutePositionFromRelativePosition(anchor.start, anchor.doc);
    const end = Y.createAbsolutePositionFromRelativePosition(anchor.end, anchor.doc);
    if (start && end) field.setSelectionRange(start.index, end.index, anchor.direction);
  }, [text]);

  useLayoutEffect(() => {
    canEditRef.current = canEdit;
    if (canEdit) return;
    if (compositionRef.current) {
      const localValue = textareaRef.current?.value ?? text;
      const localChanged = localValue !== compositionRef.current.original;
      compositionRef.current.doc.destroy(); compositionRef.current = null;
      if (localChanged) holdConflict(localValue, true);
    }
    selectionRestoreRef.current = null;
    // Keep any unsent overlap or IME text available for copying without sending it.
    if (!conflictRef.current) setText(documentRef.current?.getText('body').toString() ?? '');
  }, [canEdit]);

  useLayoutEffect(() => {
    if (visibleScopeRef.current === documentScope) return;
    visibleScopeRef.current = documentScope;
    compositionRef.current?.doc.destroy(); compositionRef.current = null;
    visibleDraftRef.current?.doc.destroy(); visibleDraftRef.current = null;
    conflictRef.current = false; setConflictText(null);
    documentRef.current = null;
    selectionRestoreRef.current = null;
    ignoreComposedInputRef.current = null;
    setText(''); setReady(false); setMembers([]); setStreamStatus('connecting');
  }, [documentScope]);

  useEffect(() => {
    selectionRestoreRef.current = null;
    compositionRef.current?.doc.destroy(); compositionRef.current = null;
    visibleDraftRef.current?.doc.destroy(); visibleDraftRef.current = null;
    conflictRef.current = false; setConflictText(null);
    ignoreComposedInputRef.current = null;
    setText('');
    setReady(false);
    setAccessLost(false);
    setRevision(0);
    setError('');
    setStatus('loading');
    setMembers([]);
    setStreamStatus('connecting');
    let active = true;
    let sending = false;
    let polling = false;
    let recovering = false;
    let loaded = false;
    let loadingInitial = false;
    const pending: PendingUpdate[] = [];
    const ydoc = new Y.Doc();
    const watchId = crypto.randomUUID();
    let streamOpen = false;
    let editingExpiry: ReturnType<typeof setTimeout> | undefined;
    let presenceExpiry: ReturnType<typeof setTimeout> | undefined;
    const clearExpiry = () => { clearTimeout(editingExpiry); clearTimeout(presenceExpiry); };
    const showPresence = (people: PresentMember[]) => {
      clearExpiry();
      setStreamStatus('live');
      setMembers(document.hidden ? [] : people);
      if (people.some((person) => person.editing)) editingExpiry = setTimeout(() => {
        if (active && visibleScopeRef.current === documentScope)
          setMembers((current) => current.map(({ memberId, displayName }) => ({ memberId, displayName })));
      }, editingTimeoutMs);
      presenceExpiry = setTimeout(() => {
        if (active && visibleScopeRef.current === documentScope) { setMembers([]); setStreamStatus('interrupted'); }
      }, presenceTimeoutMs);
    };
    const interrupt = () => {
      streamOpen = false; clearExpiry(); setMembers([]); setStreamStatus('interrupted');
    };
    const clearHiddenMembers = () => { if (document.hidden) setMembers([]); };
    document.addEventListener('visibilitychange', clearHiddenMembers);
    documentRef.current = ydoc;
    const source = { workspaceId, projectId, cardId, expectedMemberId: '' };
    const loseAccess = (reason: unknown) => {
      if (!/Team account changed|team workspace is not saved|Team access was revoked|Team action is not permitted/i.test(messageOf(reason))) return false;
      if (!active || visibleScopeRef.current !== documentScope) return true;
      active = false;
      clearExpiry();
      if (source.expectedMemberId) void window.studio.stopTeamDraftWatch(watchId);
      compositionRef.current?.doc.destroy(); compositionRef.current = null;
      visibleDraftRef.current?.doc.destroy(); visibleDraftRef.current = null;
      documentRef.current = null;
      selectionRestoreRef.current = null;
      conflictRef.current = false; setConflictText(null);
      setText(''); setRevision(0); setReady(false); setMembers([]); setAccessLost(true);
      setStatus('access');
      setError({ key: 'accessHint' });
      return true;
    };
    const syncFailed = (reason: unknown, label: DraftText = 'unsaved') => {
      if (!active || loseAccess(reason) || conflictRef.current) return;
      setStatus(label); setError({ message: messageOf(reason) });
    };
    const resume = () => canEditRef.current ? window.studio.resumeTeamCardDraftUpdates(source) : Promise.resolve(0);
    const applyRemote = (update: string) => {
      const body = ydoc.getText('body');
      const before = body.toString();
      const field = textareaRef.current;
      if (loaded && update && field && !compositionRef.current && !conflictRef.current && !visibleDraftRef.current && field.value === before) {
        const snapshot = new Y.Doc();
        Y.applyUpdate(snapshot, Y.encodeStateAsUpdate(ydoc));
        visibleDraftRef.current = { doc: snapshot, text: before };
      }
      const anchor = selectionRestoreRef.current?.doc === ydoc ? selectionRestoreRef.current :
        field && document.activeElement === field && !compositionRef.current ? {
          doc: ydoc, start: Y.createRelativePositionFromTypeIndex(body, field.selectionStart),
          end: Y.createRelativePositionFromTypeIndex(body, field.selectionEnd), direction: field.selectionDirection,
        } : null;
      if (update) Y.applyUpdate(ydoc, Uint8Array.from(atob(update), (character) => character.charCodeAt(0)), 'remote');
      if (body.toString() === before && visibleDraftRef.current?.text === before) {
        visibleDraftRef.current.doc.destroy(); visibleDraftRef.current = null;
      }
      if (active && visibleScopeRef.current === documentScope && !compositionRef.current && !conflictRef.current) {
        const next = body.toString();
        if (next !== before && anchor) selectionRestoreRef.current = anchor;
        setText(next);
      }
    };
    const flush = async () => {
      if (!active || !canEditRef.current || sending || !pending.length) return;
      sending = true;
      while (active && canEditRef.current && pending.length) {
        const next = pending[0]!;
        try {
          if (!conflictRef.current) setStatus('syncing');
          const saved = await window.studio.updateTeamCardDraft({ ...source, ...next });
          if (!active) return;
          pending.shift();
          applyRemote(saved.update);
          setRevision((value) => Math.max(value, saved.revision)); if (!conflictRef.current) setError('');
        } catch (reason) {
          syncFailed(reason);
          break;
        }
      }
      sending = false;
      if (active && !pending.length && !conflictRef.current) setStatus('saved');
      if (active && pending.length && !canEditRef.current && !conflictRef.current) setStatus('unsaved');
    };
    retrySyncRef.current = async () => {
      if (!active || recovering || sending || polling || (pending.length && !canEditRef.current)) return;
      recovering = true;
      setStatus('syncing');
      try {
        await flush();
        if (!active || pending.length) return;
        await resume();
        if (!active) return;
        const draft = await window.studio.teamCardDraft(source);
        if (!active || pending.length || conflictRef.current) return;
        applyRemote(draft.update);
        setRevision((value) => Math.max(value, draft.revision));
        setError(''); setStatus('saved');
      } catch (reason) {
        syncFailed(reason);
      } finally { recovering = false; }
    };
    const onUpdate = (update: Uint8Array, origin: unknown) => {
      if (!active || origin === 'remote') return;
      // The first mutation may already be committed remotely. Keep its exact bytes and ID.
      // Later keystrokes need durable storage even while that request is waiting for a reply.
      const tail = pending.length > 1 ? pending.at(-1) : undefined;
      let supersedes: string | undefined;
      if (tail) {
        const merged = Y.mergeUpdates([Uint8Array.from(atob(tail.update), (c) => c.charCodeAt(0)), update]);
        if (merged.byteLength <= 64 * 1024) {
          supersedes = tail.mutationId;
          pending.pop();
          update = merged;
        }
      }
      let binary = '';
      for (const byte of update) binary += String.fromCharCode(byte);
      const next = { mutationId: crypto.randomUUID(), update: btoa(binary) };
      pending.push(next);
      if (pending.length > 1) {
        void window.studio.stageTeamCardDraftUpdate({ ...source, ...next, supersedes,
          predecessors: pending.slice(0, -1) }).catch((reason: unknown) => {
          if (pending.includes(next)) syncFailed(reason);
        });
        // The active upload drains the queue. After a failure, retry on reconnect or poll,
        // rather than issuing another network request for every offline keystroke.
        return;
      }
      void flush();
    };
    ydoc.on('update', onUpdate);
    const loadInitial = async () => {
      if (!active || loaded || loadingInitial) return;
      loadingInitial = true;
      try {
        // Pin one account for this document, including staged keystrokes, retries and reconnects.
        if (!source.expectedMemberId) {
          const connection = (await window.studio.teamConnections()).find((entry) => entry.workspaceId === workspaceId);
          if (!active || visibleScopeRef.current !== documentScope) return;
          if (!connection?.memberId) throw new Error('This team workspace is not saved on this device.');
          source.expectedMemberId = connection.memberId;
          void window.studio.startTeamDraftWatch({ watchId, ...source })
            .catch((reason: unknown) => { if (active && !loseAccess(reason)) interrupt(); });
        }
        const draft = await window.studio.teamCardDraft(source);
        if (!active || visibleScopeRef.current !== documentScope) return;
        const saved = canEditRef.current ? await window.studio.pendingTeamCardDraftUpdates(source) : [];
        if (!active || visibleScopeRef.current !== documentScope) return;
        const pendingOnDisk = canEditRef.current ? saved : [];
        applyRemote(draft.update);
        for (const item of pendingOnDisk) applyRemote(item.update);
        setRevision((current) => Math.max(current, draft.revision));
        setStatus(pendingOnDisk.length ? 'resuming' : 'saved');
        if (pendingOnDisk.length) {
          await resume();
          if (!active) return;
          const current = await window.studio.teamCardDraft(source);
          if (!active) return;
          applyRemote(current.update); setRevision((value) => Math.max(value, current.revision));
          setStatus('saved');
        }
        loaded = true; setReady(true);
        setError('');
      } catch (reason) {
        syncFailed(reason, 'offline');
      } finally { loadingInitial = false; }
    };
    void loadInitial();
    const timer = setInterval(() => {
      if (!active) return;
      if (!loaded) { void loadInitial(); return; }
      if (polling || sending || recovering) return;
      if (pending.length && canEditRef.current) { void flush(); return; }
      polling = true;
      void resume().then(() => window.studio.teamCardDraft(source)).then((draft) => {
        if (!active) return;
        applyRemote(draft.update); setRevision((value) => Math.max(value, draft.revision));
        if (pending.length) void flush();
        else if (!conflictRef.current) { setStatus('saved'); setError(''); }
      }).catch((reason: unknown) => syncFailed(reason, 'offline'))
        .finally(() => { polling = false; });
    }, 5_000);
    const unsubscribe = window.studio.onTeamDraftEvent((event) => {
      if (!active || event.watchId !== watchId || visibleScopeRef.current !== documentScope) return;
      if ('event' in event) {
        if (event.event.type === 'presence' && streamOpen) showPresence(event.event.members);
        if (event.event.type === 'card') onCardChanged?.();
        if (event.event.type === 'draft' && loaded) {
          void window.studio.teamCardDraft(source).then((draft) => {
            if (!active) return;
            applyRemote(draft.update); setRevision((value) => Math.max(value, draft.revision));
          }).catch((reason: unknown) => syncFailed(reason));
        }
      } else if (event.type === 'connected') {
        streamOpen = true; showPresence([]);
        if (loaded) void flush();
        else void loadInitial();
      } else if (!loseAccess(event.message)) {
        interrupt();
      }
    });
    return () => {
      if (active && source.expectedMemberId) void window.studio.stopTeamDraftWatch(watchId);
      active = false;
      clearInterval(timer);
      clearExpiry(); document.removeEventListener('visibilitychange', clearHiddenMembers);
      unsubscribe();
      ydoc.off('update', onUpdate);
      ydoc.destroy();
      documentRef.current = null;
      selectionRestoreRef.current = null;
      compositionRef.current?.doc.destroy(); compositionRef.current = null;
      visibleDraftRef.current?.doc.destroy(); visibleDraftRef.current = null;
      conflictRef.current = false;
      ignoreComposedInputRef.current = null;
      retrySyncRef.current = () => undefined;
    };
  }, [workspaceId, projectId, cardId, retryToken]);

  const [startedWith, setStartedWith] = useState(0);
  useEffect(() => {
    const document = documentRef.current;
    if (!start || start.token === startedWith || !document || !ready || !canEdit || conflictRef.current) return;
    setStartedWith(start.token);
    if (start.text && !document.getText('body').length) {
      const copy = new Y.Doc();
      const state = Y.encodeStateAsUpdate(document);
      Y.applyUpdate(copy, state);
      copy.clientID = startId(state, start.text);
      const before = Y.encodeStateVector(copy);
      copy.getText('body').insert(0, start.text);
      Y.applyUpdate(document, Y.encodeStateAsUpdate(copy, before), 'start');
      copy.destroy();
      setText(document.getText('body').toString());
    }
    textareaRef.current?.focus();
  }, [start, startedWith, ready, canEdit]);

  const saved = ready && status === 'saved' && !error;
  useEffect(() => { onState?.({ text, ready, saved }); }, [text, ready, saved]);

  const edit = (value: string) => {
    const document = documentRef.current;
    if (!document || !ready || !canEdit || conflictRef.current) return;
    selectionRestoreRef.current = null;
    const shared = document.getText('body');
    const visible = visibleDraftRef.current;
    const change = changedText(visible?.text ?? shared.toString(), value);
    const from = visible ? Y.createAbsolutePositionFromRelativePosition(
      Y.createRelativePositionFromTypeIndex(visible.doc.getText('body'), change.start), document) : null;
    const to = visible ? Y.createAbsolutePositionFromRelativePosition(
      Y.createRelativePositionFromTypeIndex(visible.doc.getText('body'), change.end), document) : null;
    const start = from?.index ?? change.start;
    const end = to?.index ?? change.end;
    if (end < start || (visible && shared.toString().slice(start, end) !== visible.text.slice(change.start, change.end))) {
      holdConflict(value);
      return;
    }
    document.transact(() => {
      shared.delete(start, end - start);
      shared.insert(start, change.inserted);
    });
    const merged = shared.toString();
    const field = textareaRef.current;
    if (field && merged !== value) {
      const position = field.selectionStart;
      const mapped = position <= change.start ? position + start - change.start
        : position <= change.start + change.inserted.length ? start + position - change.start
          : end + position - change.start - change.inserted.length;
      field.value = merged;
      field.setSelectionRange(mapped, mapped, field.selectionDirection);
    }
    visibleDraftRef.current?.doc.destroy(); visibleDraftRef.current = null;
    setText(merged);
  };

  const startComposition = () => {
    const document = documentRef.current;
    if (!document || !ready || !canEdit || compositionRef.current) return;
    const base = new Y.Doc();
    Y.applyUpdate(base, Y.encodeStateAsUpdate(visibleDraftRef.current?.doc ?? document));
    compositionRef.current = { doc: base, original: base.getText('body').toString() };
    selectionRestoreRef.current = null;
  };

  const endComposition = (field: HTMLTextAreaElement) => {
    const composition = compositionRef.current;
    compositionRef.current = null;
    if (!composition) return;
    const value = field.value;
    ignoreComposedInputRef.current = value;
    const document = documentRef.current;
    if (!document || !ready || !canEdit) {
      composition.doc.destroy();
      setText(document?.getText('body').toString() ?? '');
      return;
    }
    const shared = composition.doc.getText('body');
    const before = Y.encodeStateVector(composition.doc);
    if (value !== composition.original) {
      const change = changedText(composition.original, value);
      const current = document.getText('body');
      const from = Y.createAbsolutePositionFromRelativePosition(
        Y.createRelativePositionFromTypeIndex(shared, change.start), document);
      const to = Y.createAbsolutePositionFromRelativePosition(
        Y.createRelativePositionFromTypeIndex(shared, change.end), document);
      if (!from || !to || to.index < from.index ||
        current.toString().slice(from.index, to.index) !== composition.original.slice(change.start, change.end)) {
        composition.doc.destroy();
        holdConflict(value);
        return;
      }
      composition.doc.transact(() => {
        shared.delete(change.start, change.end - change.start);
        shared.insert(change.start, change.inserted);
      });
    }
    const anchor: SelectionAnchor = { doc: document,
      start: Y.createRelativePositionFromTypeIndex(shared, field.selectionStart),
      end: Y.createRelativePositionFromTypeIndex(shared, field.selectionEnd), direction: field.selectionDirection };
    if (value !== composition.original) Y.applyUpdate(document, Y.encodeStateAsUpdate(composition.doc, before), 'composition');
    composition.doc.destroy();
    const merged = document.getText('body').toString();
    selectionRestoreRef.current = merged === value ? null : anchor;
    if (merged !== value) field.value = merged;
    visibleDraftRef.current?.doc.destroy(); visibleDraftRef.current = null;
    setText(merged);
  };

  const label = draftLabels(language ?? uiLanguage);
  const t = language && detailCopy(language);
  const others = ownMemberId ? members.filter(member => member.memberId !== ownMemberId) : members;
  const editors = others.filter((member) => member.editing);
  const viewers = embedded ? [] : others.filter((member) => !member.editing);
  const colorMembers = projectMembers === undefined ? fallbackMembers : projectMembers;
  const names = (people: PresentMember[], together = false) => people.map((member, index) =>
    <Fragment key={member.memberId}>
      {index > 0 && (together && index === people.length - 1 ? label('and') : ', ')}
      <span className="team-card-presence-person" data-color={projectMemberColor(member.memberId, colorMembers)}>
        {member.displayName}
      </span>
    </Fragment>);

  // Nobody writes here right now. A draft that says nothing needs no status of its own.
  // The card around it names a lost connection once. The state above the text stays, so nothing moves while someone types.
  const outage = !!embedded && !!error && 'message' in error && isTransportOutage(error.message);
  const quiet = collapsed || (embedded && (status === 'saved' || status === 'offline') && !text);
  return <section className="team-card-draft" aria-label={label('region', cardTitle)}>
    <div className="team-card-draft-heading" hidden={quiet && (!error || outage)}>{!embedded && <div>
      {t ? <><h4>{t('draft')}</h4><p>{t('draftHint')}</p></> :
        <><h3>{cardTitle}</h3><p>{detailCopy(uiLanguage)('draftHint')}</p></>}
    </div>}
      <span className="team-card-save-state" data-state={error ? 'error' : status === 'saved' ? 'saved' : 'pending'} role="status">{label(status)}{revision && !embedded ? ` · ${label('version', revision)}` : ''}</span></div>
    {!accessLost && !(quiet && collapsed) && !(embedded && streamStatus === 'interrupted') && <div className="team-card-presence" aria-live="polite">
      <span className="team-card-presence-state" data-state={streamStatus}>{label(streamStatus)}</span>
      {streamStatus === 'live' && editors.length ? <span className="team-card-presence-editing" data-together={editors.length > 1}>
        {editors.length === 1 && label('editing')}{names(editors, true)}
        {editors.length > 1 && label('together')}
      </span> : null}
      {streamStatus === 'live' && viewers.length ? <span>{label('viewing')}{names(viewers)}</span> : null}
      {streamStatus === 'interrupted' ? <span>{label('retrying')}</span> : null}
    </div>}
    <div hidden={collapsed && conflictText === null}>
    <textarea ref={textareaRef} value={text} onChange={(event) => {
      const value = event.currentTarget.value;
      if (compositionRef.current) { setText(value); return; }
      if (ignoreComposedInputRef.current === value) { ignoreComposedInputRef.current = null; return; }
      ignoreComposedInputRef.current = null;
      edit(value);
    }} onCompositionStart={startComposition} onCompositionEnd={(event) => endComposition(event.currentTarget)}
      disabled={!ready} readOnly={!canEdit || conflictText !== null} maxLength={20_000}
      aria-label={label(conflictText !== null ? 'copyLabel' : canEdit ? 'editLabel' : 'readLabel')}
      placeholder={t ? (canEdit ? t('write') : '') : label('ask')} />
    {!canEdit ? <p className="team-workspace-muted">{label('readOnly')}</p> : null}
    {children}
    </div>
    {error && !outage ? <div className="team-card-sync-error inline-error" role="alert"><p>{'key' in error ? label(error.key) : teamFailure(error.message, language ?? uiLanguage)}</p>
      {!accessLost && <p>{label('keep')}</p>}
      {(!ready || canEdit || conflictText !== null) && <button type="button" className="text-button" onClick={() => {
        if (conflictText !== null) {
          if (!window.confirm(label('discard'))) return;
          conflictRef.current = false; setConflictText(null); setError('');
          setText(documentRef.current?.getText('body').toString() ?? '');
          retrySyncRef.current();
        } else if (ready) retrySyncRef.current();
        else setRetryToken((value) => value + 1);
      }}>{label(conflictText !== null ? 'loadSaved' : ready ? 'syncNow' : 'reconnect')}</button>}</div> : null}
  </section>;
}
