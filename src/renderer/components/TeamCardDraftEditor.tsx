import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import './team-workspace-view.css';

type PendingUpdate = { mutationId: string; update: string };
type PresentMember = { memberId: string; displayName: string; editing?: true };
type SelectionAnchor = { doc: Y.Doc; start: Y.RelativePosition; end: Y.RelativePosition;
  direction: HTMLTextAreaElement['selectionDirection'] };
type CompositionDraft = { doc: Y.Doc; original: string };
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

function changedText(previous: string, value: string): { start: number; end: number; inserted: string } {
  let start = 0;
  while (start < previous.length && start < value.length && previous[start] === value[start]) start++;
  let suffix = 0;
  while (suffix < previous.length - start && suffix < value.length - start &&
    previous[previous.length - 1 - suffix] === value[value.length - 1 - suffix]) suffix++;
  return { start, end: previous.length - suffix, inserted: value.slice(start, value.length - suffix) };
}

/** Collaborative text is still a proposal; this editor never changes the accepted card. */
export function TeamCardDraftEditor({ workspaceId, projectId, cardId, cardTitle, canEdit, onCardChanged }: {
  workspaceId: string; projectId: string; cardId: string; cardTitle: string; canEdit: boolean;
  onCardChanged?: () => void;
}) {
  const documentRef = useRef<Y.Doc | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const selectionRestoreRef = useRef<SelectionAnchor | null>(null);
  const compositionRef = useRef<CompositionDraft | null>(null);
  const ignoreComposedInputRef = useRef<string | null>(null);
  const retrySyncRef = useRef<() => void>(() => undefined);
  const [text, setText] = useState('');
  const [ready, setReady] = useState(false);
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState('Lade Entwurf…');
  const [members, setMembers] = useState<PresentMember[]>([]);
  const [streamStatus, setStreamStatus] = useState<'connecting' | 'live' | 'interrupted'>('connecting');
  const [error, setError] = useState('');
  const [retryToken, setRetryToken] = useState(0);
  const documentScope = `${workspaceId}:${projectId}:${cardId}:${retryToken}`;
  const visibleScopeRef = useRef(documentScope);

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
    if (canEdit || !compositionRef.current) return;
    compositionRef.current.doc.destroy(); compositionRef.current = null;
    selectionRestoreRef.current = null;
    setText(documentRef.current?.getText('body').toString() ?? '');
  }, [canEdit]);

  useLayoutEffect(() => {
    if (visibleScopeRef.current === documentScope) return;
    visibleScopeRef.current = documentScope;
    compositionRef.current?.doc.destroy(); compositionRef.current = null;
    documentRef.current = null;
    selectionRestoreRef.current = null;
    ignoreComposedInputRef.current = null;
    setText(''); setReady(false);
  }, [documentScope]);

  useEffect(() => {
    selectionRestoreRef.current = null;
    compositionRef.current?.doc.destroy(); compositionRef.current = null;
    ignoreComposedInputRef.current = null;
    setText('');
    setReady(false);
    setError('');
    setStatus('Lade Entwurf…');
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
    documentRef.current = ydoc;
    const source = { workspaceId, projectId, cardId };
    const applyRemote = (update: string) => {
      const body = ydoc.getText('body');
      const before = body.toString();
      const field = textareaRef.current;
      const anchor = selectionRestoreRef.current?.doc === ydoc ? selectionRestoreRef.current :
        field && document.activeElement === field && !compositionRef.current ? {
          doc: ydoc, start: Y.createRelativePositionFromTypeIndex(body, field.selectionStart),
          end: Y.createRelativePositionFromTypeIndex(body, field.selectionEnd), direction: field.selectionDirection,
        } : null;
      if (update) Y.applyUpdate(ydoc, Uint8Array.from(atob(update), (character) => character.charCodeAt(0)), 'remote');
      if (active && visibleScopeRef.current === documentScope && !compositionRef.current) {
        const next = body.toString();
        if (next !== before && anchor) selectionRestoreRef.current = anchor;
        setText(next);
      }
    };
    const flush = async () => {
      if (!active || sending || !pending.length) return;
      sending = true;
      while (active && pending.length) {
        const next = pending[0]!;
        try {
          setStatus('Synchronisiere…');
          const saved = await window.studio.updateTeamCardDraft({ ...source, ...next });
          if (!active) return;
          pending.shift();
          applyRemote(saved.update);
          setRevision(saved.revision); setError('');
        } catch (reason) {
          if (active) { setStatus('Nicht synchronisiert'); setError(messageOf(reason)); }
          break;
        }
      }
      sending = false;
      if (active && !pending.length) setStatus('Synchronisiert');
    };
    retrySyncRef.current = () => {
      if (!active || recovering) return;
      recovering = true;
      setStatus('Synchronisiere…');
      void window.studio.resumeTeamCardDraftUpdates(source)
        .then(() => window.studio.teamCardDraft(source))
        .then(async (draft) => {
          if (!active) return;
          applyRemote(draft.update);
          setRevision((value) => Math.max(value, draft.revision));
          setError('');
          await flush();
          if (active && !pending.length) setStatus('Synchronisiert');
        })
        .catch((reason: unknown) => { if (active) { setStatus('Nicht synchronisiert'); setError(messageOf(reason)); } })
        .finally(() => { recovering = false; });
    };
    const onUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === 'remote') return;
      let binary = '';
      for (const byte of update) binary += String.fromCharCode(byte);
      pending.push({ mutationId: crypto.randomUUID(), update: btoa(binary) });
      setStatus('Synchronisiere…');
      void flush();
    };
    ydoc.on('update', onUpdate);
    const loadInitial = async () => {
      if (!active || loaded || loadingInitial) return;
      loadingInitial = true;
      try {
        const pendingOnDisk = await window.studio.pendingTeamCardDraftUpdates(source);
        const draft = await window.studio.teamCardDraft(source);
        if (!active || visibleScopeRef.current !== documentScope) return;
        applyRemote(draft.update);
        for (const item of pendingOnDisk) applyRemote(item.update);
        setRevision((current) => Math.max(current, draft.revision)); loaded = true; setReady(true);
        setStatus(pendingOnDisk.length ? 'Wiederhole ausstehende Änderungen…' : 'Synchronisiert');
        if (pendingOnDisk.length) {
          await window.studio.resumeTeamCardDraftUpdates(source);
          if (!active) return;
          const current = await window.studio.teamCardDraft(source);
          applyRemote(current.update); setRevision((value) => Math.max(value, current.revision)); setStatus('Synchronisiert');
        }
        setError('');
      } catch (reason) {
        if (active) { setStatus('Nicht verbunden'); setError(messageOf(reason)); }
      } finally { loadingInitial = false; }
    };
    void loadInitial();
    const timer = setInterval(() => {
      if (!active) return;
      if (!loaded) { void loadInitial(); return; }
      if (polling) return;
      polling = true;
      void window.studio.resumeTeamCardDraftUpdates(source).then(() => window.studio.teamCardDraft(source)).then((draft) => {
        if (!active) return;
        applyRemote(draft.update); setRevision((value) => Math.max(value, draft.revision));
        if (pending.length) void flush();
        else { setStatus('Synchronisiert'); setError(''); }
      }).catch((reason: unknown) => { if (active) { setStatus('Nicht verbunden'); setError(messageOf(reason)); } })
        .finally(() => { polling = false; });
    }, 5_000);
    const unsubscribe = window.studio.onTeamDraftEvent((event) => {
      if (!active || event.watchId !== watchId) return;
      if ('event' in event) {
        if (event.event.type === 'presence') setMembers(event.event.members);
        if (event.event.type === 'card') onCardChanged?.();
        if (event.event.type === 'draft' && loaded) {
          void window.studio.teamCardDraft(source).then((draft) => {
            if (!active) return;
            applyRemote(draft.update); setRevision((value) => Math.max(value, draft.revision));
          }).catch((reason: unknown) => { if (active) { setStatus('Nicht synchronisiert'); setError(messageOf(reason)); } });
        }
      } else if (event.type === 'connected') {
        setStreamStatus('live');
        if (loaded) void flush();
        else void loadInitial();
      } else {
        setMembers([]); setStreamStatus('interrupted');
      }
    });
    void window.studio.startTeamDraftWatch({ watchId, ...source })
      .catch(() => { if (active) setStreamStatus('interrupted'); });
    return () => {
      active = false;
      clearInterval(timer);
      unsubscribe();
      void window.studio.stopTeamDraftWatch(watchId);
      ydoc.off('update', onUpdate);
      ydoc.destroy();
      documentRef.current = null;
      selectionRestoreRef.current = null;
      compositionRef.current?.doc.destroy(); compositionRef.current = null;
      ignoreComposedInputRef.current = null;
      retrySyncRef.current = () => undefined;
    };
  }, [workspaceId, projectId, cardId, retryToken]);

  const edit = (value: string) => {
    const document = documentRef.current;
    if (!document || !ready || !canEdit) return;
    selectionRestoreRef.current = null;
    const shared = document.getText('body');
    const change = changedText(shared.toString(), value);
    document.transact(() => {
      shared.delete(change.start, change.end - change.start);
      shared.insert(change.start, change.inserted);
    });
    setText(value);
  };

  const startComposition = () => {
    const document = documentRef.current;
    if (!document || !ready || !canEdit || compositionRef.current) return;
    const base = new Y.Doc();
    Y.applyUpdate(base, Y.encodeStateAsUpdate(document));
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
    setText(merged);
  };

  const editors = members.filter((member) => member.editing);
  const viewers = members.filter((member) => !member.editing);

  return <section className="team-card-draft" aria-label={`Gemeinsamer Entwurf für ${cardTitle}`}>
    <div className="team-card-draft-heading"><div><h3>{cardTitle}</h3><p>Gemeinsamer Entwurf · noch nicht als Kartenbeschreibung übernommen</p></div>
      <span className="team-card-save-state" data-state={error ? 'error' : status === 'Synchronisiert' ? 'saved' : 'pending'} role="status">{status}{revision ? ` · Stand ${revision}` : ''}</span></div>
    <div className="team-card-presence" aria-live="polite">
      <span className="team-card-presence-state" data-state={streamStatus}>
        {streamStatus === 'live' ? 'Live verbunden' : streamStatus === 'connecting' ? 'Live-Verbindung wird aufgebaut…' : 'Live-Verbindung unterbrochen'}</span>
      {streamStatus === 'live' && editors.length ? <span className="team-card-presence-editing">Bearbeitet gerade: {editors.map((member) => member.displayName).join(', ')}</span> : null}
      {streamStatus === 'live' && viewers.length ? <span>Geöffnet von: {viewers.map((member) => member.displayName).join(', ')}</span> : null}
      {streamStatus === 'interrupted' ? <span>Der regelmäßige Abgleich versucht weiter zu verbinden.</span> : null}
    </div>
    <textarea ref={textareaRef} value={text} onChange={(event) => {
      const value = event.currentTarget.value;
      if (compositionRef.current) { setText(value); return; }
      if (ignoreComposedInputRef.current === value) { ignoreComposedInputRef.current = null; return; }
      ignoreComposedInputRef.current = null;
      edit(value);
    }} onCompositionStart={startComposition} onCompositionEnd={(event) => endComposition(event.currentTarget)}
      disabled={!ready} readOnly={!canEdit} maxLength={20_000}
      aria-label={canEdit ? 'Gemeinsamen Kartenentwurf bearbeiten' : 'Gemeinsamen Kartenentwurf lesen'}
      placeholder="Was soll das Team an dieser Karte planen?" />
    {!canEdit ? <p className="team-workspace-muted">Für dieses Projekt ist dein Zugang auf Lesen begrenzt.</p> : null}
    {error ? <div className="team-card-sync-error inline-error" role="alert"><p>{error}</p><p>Eingaben ohne Host-Bestätigung bleiben hier sichtbar. Geschütztes lokales Speichern kann bei diesem Fehler nicht vorausgesetzt werden.</p>
      <button type="button" className="text-button" onClick={() => ready ? retrySyncRef.current() : setRetryToken((value) => value + 1)}>
        {ready ? 'Jetzt synchronisieren' : 'Erneut verbinden'}</button></div> : null}
  </section>;
}
