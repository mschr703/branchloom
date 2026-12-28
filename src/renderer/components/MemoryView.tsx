import { failureText } from '../failure-text';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { noteCounts, useWorkspaceText } from '../workspace-language';
import { graphWheel } from '../graph-wheel';
import { createRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Files, Network, Download, Eye, Link2, Pencil, Plus, RotateCcw, Search, Trash2, Upload, ZoomIn, ZoomOut } from 'lucide-react';
import type { MemoryNote, MemoryVaultImportPreview, ProjectSnapshot } from '../../shared/types';
import { DEFAULT_GRAPH_VIEWPORT, graphScope, layoutFocusedNotes, layoutNetworkNotes, linkedIdsForBody, noteEdges, panGraphViewport, zoomGraphViewport, type GraphScope, type GraphViewport } from '../memory-graph';
import { noteTitleKey } from '../../shared/memory-links';
import { NoteLinkPicker, linkInsertion, type LinkInsertion } from './NoteLinkPicker';
import { MemoryMarkdown, memoryMarkdownFileName, parseMemoryMarkdownFile, serializeMemoryNote } from '../memory-markdown';
import { emptyNoteNavigation, filterMemoryNotes, nextMemoryNote, openMemoryNote, previousMemoryNote } from '../memory-navigation';
import { sourceSessionIdFromNote } from '../activity-transcript';
import type { Mutate } from './shared';
import { MemoryVaultImportDialog } from './MemoryVaultImportDialog';
import { MemoryGitSourcePanel } from './MemoryGitSourcePanel';
import { useMemoryText } from './memory-phrases-language';
import { ProjectKnowledgeIndex } from './ProjectKnowledgeIndex';
import { TeamMemoryView } from './TeamMemoryView';
import { BookOpenCheck, UsersRound, Waypoints } from 'lucide-react';
import { projectAtlas } from '../knowledge-atlas';
import { KnowledgeAtlas, type AtlasSession } from './KnowledgeAtlas';
import { localFacts } from '../knowledge-facts';
import { FactSources, useKnowledgeFacts } from '../use-knowledge-facts';
import { KnowledgeFacts } from './KnowledgeFacts';
import { factText } from './knowledge-facts-language';
import { netText } from './knowledge-net-language';
import '../memory.css';
import '../memory-workspace.css';

interface Props { registerLeaveGuard?: (guard: () => boolean) => () => void; snapshot: ProjectSnapshot; mutate: Mutate; openNote?: { id: string; token: number } | null; onOpenSession?: (id: string) => void; onOpenCard?: (id: string) => void;
  /** Puts a question into the private chat with the manager. */
  onAsk?: (question: string) => void }

type MemoryArea = 'facts' | 'map' | 'notes' | 'graph' | 'sources' | 'team';
const areas = [['notes', 'Notizen', BookOpen], ['graph', 'Notizgraph', Network], ['sources', 'Projektquellen', Files]] as const;
const blankDraft = { title: '', body: '', tags: '' };
const draftFor = (note: MemoryNote | null) => note ? { title: note.title, body: note.body, tags: note.tags.join(', ') } : blankDraft;

export function MemoryView({ snapshot, workspaceId, mutate, openNote, onOpenSession, onOpenCard, onAsk, registerLeaveGuard }: Props & { workspaceId?: string }) {
  const tx = useWorkspaceText();
  const t = useMemoryText();
  const language = useUiLanguage();
  const locale = languageLocale(language);
  const [area, setArea] = useState<MemoryArea>(() => openNote ? 'notes' : 'map');
  const [teamEditing, setTeamEditing] = useState(false);
  const [query, setQuery] = useState('');
  const [navigation, setNavigation] = useState(() => ({ ...emptyNoteNavigation(),
    currentId: openNote?.id ?? snapshot.notes[0]?.id ?? null }));
  const selectedId = navigation.currentId;
  const [activeTag, setActiveTag] = useState('');
  const [graphMode, setGraphMode] = useState<'focus' | 'all'>('all');
  const [draft, setDraft] = useState(() => draftFor(snapshot.notes.find((n) => n.id === selectedId) ?? null));
  const [newNote, setNewNote] = useState(false);
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const [saving, setSaving] = useState(false);
  const [linkAt, setLinkAt] = useState<LinkInsertion | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const previousProject = useRef(snapshot.project.id);
  const atlas = useRef<AtlasSession | null>(null);
  const questionDraft = useMemo(() => createRef<string>(), [snapshot.project.id, snapshot.team?.workspaceId, workspaceId]);
  const readsFacts = area === 'map' || area === 'sources' || area === 'facts';
  // Terminal output replaces snapshot.sessions on every chunk. It never changes these records.
  const readFacts = useMemo(() => readsFacts ? (active: () => boolean) => localFacts(snapshot, active) : null,
    [readsFacts, snapshot.project, snapshot.cards, snapshot.notes, snapshot.goals, snapshot.cardQuestions, snapshot.proofCounts, snapshot.team?.workspaceId, workspaceId]);
  const facts = useKnowledgeFacts(readFacts, JSON.stringify([snapshot.project.id, workspaceId, snapshot.team?.workspaceId]));
  const projectMap = useMemo(() => area === 'map' ? projectAtlas(snapshot) : null, [area, snapshot]);
  const beforeNew = useRef<{ navigation: typeof navigation; area: MemoryArea } | null>(null);
  const [importError, setImportError] = useState('');
  const [exportMessage, setExportMessage] = useState('');
  const [exportPending, setExportPending] = useState(false);
  const [vaultPreview, setVaultPreview] = useState<MemoryVaultImportPreview | null>(null);
  const [vaultSelection, setVaultSelection] = useState<Set<string>>(new Set());
  const [vaultPending, setVaultPending] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const notesAreaRef = useRef<HTMLDivElement | null>(null);
  const readerRef = useRef<HTMLDivElement | null>(null);
  const notes = useMemo(() => [...snapshot.notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [snapshot.notes]);
  const selected = notes.find((note) => note.id === selectedId) ?? null;
  const sourceSessionId = selected ? sourceSessionIdFromNote(selected) : null;
  const shown = useMemo(() => filterMemoryNotes(notes, query, activeTag), [notes, query, activeTag]);
  const edges = useMemo(() => noteEdges(notes), [notes]);
  const scope = useMemo(() => graphScope(shown, selectedId, graphMode, edges), [shown, selectedId, graphMode, edges]);
  const { incoming, outgoing } = useMemo(() => {
    const sources = new Set(edges.filter((e) => e.to === selectedId).map((e) => e.from));
    const targets = new Set(edges.filter((e) => e.from === selectedId).map((e) => e.to));
    return { incoming: notes.filter((note) => sources.has(note.id)), outgoing: notes.filter((note) => targets.has(note.id)) };
  }, [notes, edges, selectedId]);
  const tags = useMemo(() => [...new Set(notes.flatMap((note) => note.tags))].sort((a, b) => a.localeCompare(b, 'de-DE')), [notes]);
  const original = draftFor(selected);
  const dirty = Boolean(newNote || selected) && (draft.body !== original.body || draft.title !== original.title || draft.tags !== original.tags);
  const mayLeaveTeam = () => !teamEditing || window.confirm(tx('Ungespeicherte Team-Absprache verwerfen?'));
  const mayLeave = () => !saving && mayLeaveTeam() && (!dirty || window.confirm(tx('Ungespeicherte Änderungen an der Notiz verwerfen?')));
  useLayoutEffect(() => registerLeaveGuard?.(mayLeave), [registerLeaveGuard, dirty, saving, teamEditing]);

  function selectNote(id: string) {
    if (!notes.some((item) => item.id === id)) return;
    if (selectedId !== id && !mayLeave()) return;
    if (!shown.some((note) => note.id === id)) { setQuery(''); setActiveTag(''); }
    setNavigation((old) => openMemoryNote(old, id));
    if (window.matchMedia?.(area === 'graph' ? '(max-width: 1100px)' : '(max-width: 760px)').matches) {
      requestAnimationFrame(() => readerRef.current?.scrollIntoView?.({ block: 'start' }));
    }
  }

  function openNoteFromMap(id: string) {
    if (!notes.some((note) => note.id === id) || (id !== selectedId && !mayLeave())) return;
    setArea('notes'); setQuery(''); setActiveTag('');
    setNavigation((old) => openMemoryNote(old, id));
    notesAreaRef.current?.scrollIntoView?.({ block: 'start' });
  }

  useLayoutEffect(() => {
    if (previousProject.current === snapshot.project.id) return;
    previousProject.current = snapshot.project.id;
    setArea('map'); atlas.current = null;
    setNavigation(emptyNoteNavigation()); setNewNote(false); setDraft(blankDraft); setMode('preview');
    setLinkAt(null); beforeNew.current = null;
    setActiveTag('');
    setGraphMode('all');
    setQuery('');
    setImportError('');
    setExportMessage('');
    setVaultPreview(null);
    setVaultSelection(new Set());
  }, [snapshot.project.id]);

  useEffect(() => {
    if (openNote && notes.some((note) => note.id === openNote.id)) openNoteFromMap(openNote.id);
  }, [openNote?.id, openNote?.token, snapshot.project.id]);

  useLayoutEffect(() => {
    if (!selected) return;
    if (readerRef.current) readerRef.current.scrollTop = 0;
    setDraft(draftFor(selected));
    setNewNote(false); setLinkAt(null);
    setMode('preview');
  }, [selected?.id]);

  function beginNew(title = '') {
    if (!mayLeave()) return;
    if (!newNote) beforeNew.current = { navigation, area };
    setNavigation(emptyNoteNavigation()); setArea('notes'); setQuery(''); setActiveTag(''); setLinkAt(null);
    setGraphMode('all'); setNewNote(true); setMode('edit');
    setDraft({ ...blankDraft, title });
    requestAnimationFrame(() => (title ? bodyRef.current : titleRef.current)?.focus());
  }

  function cancelEdit() {
    if (!mayLeave()) return;
    setLinkAt(null); setMode('preview'); setNewNote(false); setDraft(draftFor(selected));
    if (newNote && beforeNew.current) {
      setNavigation(beforeNew.current.navigation);
      setArea(beforeNew.current.area);
      beforeNew.current = null;
    }
  }

  function insertLink(title: string) {
    if (!linkAt) return;
    const link = `[[${title}]]`;
    const { start, end } = linkAt;
    const before = draft.body.slice(0, start);
    const prefix = linkAt.append && before && !before.endsWith('\n') ? '\n\n' : '';
    const caret = start + prefix.length + link.length;
    setDraft((old) => ({ ...old, body: before + prefix + link + old.body.slice(end) }));
    setLinkAt(null); setArea('notes'); setMode('edit');
    requestAnimationFrame(() => {
      bodyRef.current?.focus();
      bodyRef.current?.setSelectionRange(caret, caret);
    });
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !draft.title.trim() || (!newNote && !selected)) return;
    setSaving(true);
    try {
      const saved = await mutate(() => window.studio.saveNote({
        projectId: snapshot.project.id,
        id: selected?.id,
        title: draft.title.trim(),
        body: draft.body,
        tags: draft.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
        links: linkedIdsForBody(draft.body, notes).filter((id) => id !== selected?.id),
      }));
      if (!saved) return;
      setQuery(''); setActiveTag('');
      setDraft(draftFor(saved)); setNewNote(false); setMode('preview');
      const previous = newNote ? beforeNew.current?.navigation : null;
      setNavigation((old) => openMemoryNote(previous ?? old, saved.id));
      beforeNew.current = null;
    } finally { setSaving(false); }
  }

  async function remove() {
    if (saving || !selected || !window.confirm(tx('„{title}“ löschen?').replace('{title}', () => selected.title))) return;
    setSaving(true);
    try {
      const removed = await mutate(() => window.studio.deleteNote(selected.id));
      if (removed !== null) { setNavigation(emptyNoteNavigation()); setNewNote(false); }
    } finally { setSaving(false); }
  }

  async function importMarkdown(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || !mayLeave()) return;
    setSaving(true);
    try {
      if (!/\.md$/i.test(file.name) || file.size > 500_000) throw new Error(tx('Bitte eine Markdown-Datei bis 500 KB auswählen.'));
      const parsed = parseMemoryMarkdownFile(file.name, await file.text());
      if (!newNote) beforeNew.current = { navigation, area };
      setNavigation(emptyNoteNavigation()); setArea('notes'); setLinkAt(null);
      setNewNote(true);
      setMode('edit');
      setDraft({ title: parsed.title, body: parsed.body, tags: parsed.tags.join(', ') });
      setImportError('');
    } catch (reason) {
      setImportError(failureText(reason));
    } finally { setSaving(false); }
  }

  function exportMarkdown() {
    if (!selected) return;
    const blob = new Blob([serializeMemoryNote(selected)], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = memoryMarkdownFileName(selected.title);
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  async function exportVault() {
    if (exportPending || notes.length === 0) return;
    setExportPending(true);
    setImportError('');
    setExportMessage('');
    try {
      const result = await window.studio.exportMemoryVault(snapshot.project.id);
      if (result) setExportMessage(t('{0} Notizen exportiert: {1}', result.count, result.directory));
    } catch (reason) {
      setImportError(failureText(reason));
    } finally {
      setExportPending(false);
    }
  }

  async function previewVaultImport() {
    if (vaultPending) return;
    setImportError('');
    setExportMessage('');
    try {
      const preview = await window.studio.previewMemoryVaultImport(snapshot.project.id);
      if (!preview) return;
      setVaultPreview(preview);
      setVaultSelection(new Set(preview.files.filter((file) => file.eligible).map((file) => file.key)));
    } catch (reason) { setImportError(failureText(reason)); }
  }

  async function acceptVaultImport() {
    if (!vaultPreview || vaultPending || vaultSelection.size === 0) return;
    setVaultPending(true);
    setImportError('');
    try {
      const result = await mutate(() => window.studio.acceptMemoryVaultImport({ projectId: snapshot.project.id, token: vaultPreview.token, keys: [...vaultSelection] }));
      if (result) {
        setVaultPreview(null);
        setVaultSelection(new Set());
        setExportMessage(t('{0} Notizen aus dem Vault importiert.', result.count));
      }
    } catch (reason) { setImportError(failureText(reason)); }
    finally { setVaultPending(false); }
  }

  const showNoteGraph = area === 'graph';
  const canFocus = Boolean(selected && shown.some((note) => note.id === selected.id));
  const titleTaken = draft.title && notes.some((note) => note.id !== selectedId && noteTitleKey(note.title) === noteTitleKey(draft.title));

  return <div className="standard-page memory-page">
    <div className="view-header" ref={notesAreaRef}>
      <div><h2>{t('Memory')}</h2></div>
      {area !== 'team' && <div className="memory-header-actions">
        <details className="memory-transfer"><summary>{tx('Import & Export')}</summary><div>
          <input ref={fileInputRef} className="sr-only" type="file" accept=".md,text/markdown" aria-label={tx('Markdown-Datei auswählen')} onChange={(event) => void importMarkdown(event)} />
          <button className="secondary-button" type="button" onClick={() => fileInputRef.current?.click()}><Upload size={16} /> {tx('Markdown importieren')}</button>
          <button className="secondary-button" type="button" disabled={vaultPending} onClick={() => void previewVaultImport()}><Upload size={16} /> {tx('Vault-Ordner importieren')}</button>
          <button className="secondary-button" type="button" disabled={!notes.length || exportPending} onClick={() => void exportVault()}><Download size={16} /> {exportPending ? tx('Export läuft…') : tx('Alle Notizen exportieren')}</button>
        </div></details>
        <button className="primary-button" type="button" disabled={saving} onClick={() => beginNew()}><Plus size={17} /> {tx('Neue Notiz')}</button>
      </div>}
    </div>
    <nav className="memory-areas" aria-label={t('Memory')}>
      <button type="button" data-area="map" aria-current={area === 'map' ? 'page' : undefined}
        onClick={() => { if (mayLeaveTeam()) setArea('map'); }}><Waypoints size={16} aria-hidden="true" />{netText(language, 'map')}</button>
      <button type="button" data-area="facts" aria-current={area === 'facts' ? 'page' : undefined}
        onClick={() => { if (mayLeaveTeam()) setArea('facts'); }}><BookOpenCheck size={16} aria-hidden="true" />{factText(language)('title')}</button>
      {areas.map(([id, name, Icon]) => <button key={id} type="button" data-area={id}
        aria-current={area === id ? 'page' : undefined} onClick={() => { if (mayLeaveTeam()) setArea(id); }}>
        <Icon size={16} aria-hidden="true" />{tx(name)}{id === 'notes' && dirty && <small>{tx('Ungespeichert')}</small>}
      </button>)}
      {workspaceId && <button type="button" data-area="team" aria-current={area === 'team' ? 'page' : undefined}
        onClick={() => setArea('team')}><UsersRound size={16} aria-hidden="true" />{tx('Team-Memory')}</button>}
    </nav>
    {linkAt && <NoteLinkPicker notes={notes} source={selectedId} onClose={() => setLinkAt(null)} onInsert={insertLink}
      initial={draft.body.slice(linkAt.start, linkAt.end).replace(/^\[\[/, '').replace(/\]\]$/, '')} />}
    {importError ? <p className="inline-error" role="alert">{t.message(importError)}</p> : null}
    {exportMessage ? <p className="memory-vault-feedback" role="status">{exportMessage}</p> : null}
    {vaultPreview ? <MemoryVaultImportDialog preview={vaultPreview} selected={vaultSelection} busy={vaultPending} onToggle={(key) => setVaultSelection((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; })} onAll={(all) => setVaultSelection(new Set(all ? vaultPreview.files.filter((file) => file.eligible).map((file) => file.key) : []))} onClose={() => setVaultPreview(null)} onImport={() => void acceptVaultImport()} /> : null}
    <FactSources.Provider value={{ ...facts, onOpenCard, onOpenNote: openNoteFromMap, onOpenSession }}>
    {area === 'facts' ? <KnowledgeFacts key={snapshot.project.id} /> : area === 'team' ? (workspaceId ? <TeamMemoryView workspaceId={workspaceId} projectId={snapshot.project.id} onOpenCard={onOpenCard} onEditing={setTeamEditing} />
      : <p role="status">{tx('Das Teamprojekt ist nicht verfügbar.')}</p>)
      : projectMap ? <KnowledgeAtlas net key={snapshot.project.id} projectId={snapshot.project.id} data={projectMap} session={atlas} onAsk={onAsk}
        onOpenTask={onOpenCard} onOpenRun={onOpenSession} onOpenNote={openNoteFromMap} />
      : area === 'sources' ? <ProjectKnowledgeIndex key={workspaceId} snapshot={snapshot} questionDraft={questionDraft}
          onOpenCard={onOpenCard} onOpenSession={onOpenSession} onOpenNote={openNoteFromMap} /> : <>
    {tags.length ? <div className="memory-tag-filter" aria-label={tx('Notizen nach Tag filtern')}><button className={activeTag ? '' : 'active'} type="button" aria-pressed={!activeTag} onClick={() => setActiveTag('')}>{tx('Alle')}</button>{tags.map((tag) => <button className={activeTag === tag ? 'active' : ''} key={tag} type="button" aria-pressed={activeTag === tag} onClick={() => setActiveTag(tag)}>#{tag}</button>)}</div> : null}
    <div className={showNoteGraph ? 'memory-layout' : 'memory-layout without-note-graph'}>
      <aside className="memory-list">
        <label className="search-field"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tx('Memory durchsuchen…')} aria-label={tx('Memory durchsuchen')} /></label>
        <div className="memory-list-items">
          {shown.map((note) => <button key={note.id} type="button" className={selectedId === note.id ? 'memory-item selected' : 'memory-item'} aria-current={selectedId === note.id ? 'true' : undefined} onClick={() => selectNote(note.id)}><strong>{note.title}</strong><span>{note.body.slice(0, 92) || tx('Keine Beschreibung')}</span><small>{note.tags.slice(0, 3).join(' · ') || new Date(note.updatedAt).toLocaleDateString(locale)}</small></button>)}
          {shown.length === 0 ? <p className="list-empty">{notes.length === 0 ? tx('Noch keine Notizen.') : tx('Keine Treffer.')}</p> : null}
        </div>
      </aside>
      {showNoteGraph ? <section className="graph-panel" aria-label={tx('Manuelle Notizverknüpfungen')}>
        <div className="graph-header"><div><h3>{tx('Verknüpfungen')}</h3>
          <span>{noteCounts(language, scope.notes.length, scope.edges.length)}{scope.hiddenCount ? ` · ${scope.hiddenCount} ${tx('weitere')}` : ''}</span></div>
          <div className="graph-modes" role="group" aria-label={tx('Graphansicht')}><button type="button" aria-pressed={!scope.focused} onClick={() => setGraphMode('all')}>{tx('Alle')}</button><button type="button" aria-pressed={scope.focused} disabled={!canFocus} onClick={() => setGraphMode('focus')}>{tx('Umgebung')}</button></div>
        </div>
        {shown.length || !notes.length ? <MemoryGraph scope={scope} selectedId={selectedId} onSelect={selectNote} />
          : <p className="graph-empty">{tx('Keine Notizen für diesen Filter.')}</p>}
        <p className="graph-caption">{scope.edges.length
          ? tx('Klick öffnet die Notiz. Ziehe einen Punkt oder die Fläche. Zoome mit dem Mausrad oder + und −.')
          : tx('Verbinde Notizen über „Verknüpfen“ oder mit [[Notiztitel]] im Text.')}</p>
      </section> : null}
      <div className="memory-main" ref={readerRef}>
        {newNote || selected ? <>
          <div className="memory-modebar">
            {dirty && <span>{tx('Ungespeichert')}</span>}
            <div>
              <button className="icon-button" type="button" disabled={!navigation.back.length} aria-label={tx('Vorherige Notiz')} title={tx('Vorherige Notiz')} onClick={() => mayLeave() && setNavigation(previousMemoryNote)}><ArrowLeft size={16} /></button>
              <button className="icon-button" type="button" disabled={!navigation.forward.length} aria-label={tx('Nächste Notiz')} title={tx('Nächste Notiz')} onClick={() => mayLeave() && setNavigation(nextMemoryNote)}><ArrowRight size={16} /></button>
              {selected ? <button className="secondary-button small" type="button" disabled={saving} onClick={() => {
                if (mode === 'preview') { setArea('notes'); setMode('edit'); }
                else setMode('preview');
              }}>{mode === 'preview' ? <Pencil size={14} /> : <Eye size={14} />}{mode === 'preview' ? tx('Bearbeiten') : tx('Vorschau')}</button> : null}
              {selected && mode === 'preview' && !dirty ? <button className="icon-button" aria-label={tx('Markdown exportieren')} title={tx('Markdown exportieren')} type="button" onClick={exportMarkdown}><Download size={15} /></button> : null}
              {sourceSessionId && onOpenSession ? <button className="secondary-button small" type="button" onClick={() => onOpenSession(sourceSessionId)}><ArrowUpRight size={14} /> {tx('Quellverlauf öffnen')}</button> : null}
              {selected ? <button className="icon-button danger-icon" type="button" aria-label={tx('Notiz löschen')} disabled={saving} onClick={() => void remove()}><Trash2 size={17} /></button> : null}
            </div>
          </div>
          {mode === 'preview' && selected ? <div className="memory-preview">
            <h2>{draft.title}</h2>
            <MemoryMarkdown body={draft.body} notes={notes} onOpenNote={selectNote} onCreateNote={beginNew} />
            {selected.tags.length ? <div className="memory-preview-tags">{selected.tags.map((tag) => <span key={tag}>#{tag}</span>)}</div> : null}
            {dirty && <button className="text-button" type="button" onClick={() => { setArea('notes'); setMode('edit'); }}>{tx('Zum Speichern bearbeiten')}</button>}
          </div> : <form className="memory-editor" onSubmit={(event) => void save(event)}>
            <input ref={titleRef} disabled={saving} className="memory-title" value={draft.title} onChange={(event) => setDraft((old) => ({ ...old, title: event.target.value }))} placeholder={tx('Titel der Notiz')} aria-label={tx('Titel der Notiz')} required maxLength={120} />
            {titleTaken && <p className="inline-note" role="status">{tx('Dieser Titel ist bereits vergeben. Verweise auf doppelte Titel sind nicht eindeutig.')}</p>}
            {selected && incoming.length > 0 && noteTitleKey(selected.title) !== noteTitleKey(draft.title) &&
              <p className="inline-note" role="status">{tx('Beim Umbenennen bleiben Verweise mit dem alten Titel in anderen Notizen unverändert.')}</p>}
            <label className="field-label">{tx('Text')}<textarea ref={bodyRef} disabled={saving} className="memory-body" value={draft.body}
              onChange={(event) => setDraft((old) => ({ ...old, body: event.target.value }))}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
                  event.stopPropagation(); event.preventDefault(); setLinkAt(linkInsertion(draft.body, bodyRef.current));
                }
              }} placeholder={tx('Verweise mit [[Notiztitel]] oder wähle „Verknüpfen“.')} rows={10} /></label>
            <label className="field-label">{tx('Tags (Komma getrennt)')}<input disabled={saving} value={draft.tags} onChange={(event) => setDraft((old) => ({ ...old, tags: event.target.value }))} placeholder={tx('Projekt, Idee, Entscheidung')} /></label>
            <div className="memory-editor-actions">
              <button type="button" className="secondary-button" disabled={saving} onClick={() => setLinkAt(linkInsertion(draft.body, bodyRef.current))}><Link2 size={15} /> {tx('Verknüpfen')}</button>
              <button className="text-button" type="button" disabled={saving} onClick={cancelEdit}>{tx('Abbrechen')}</button>
              <button className="primary-button" type="submit" disabled={saving || !draft.title.trim()}>{saving ? tx('Speichert…') : tx('Notiz speichern')}</button>
            </div>
          </form>}
          {selected && mode === 'preview' && <><div className="note-connections">
            <section><h3>{tx('Verweist auf')}</h3>
              {outgoing.map((note) => <button key={note.id} type="button" onClick={() => selectNote(note.id)}>{note.title}</button>)}
              <button type="button" className="connect-note" disabled={saving} onClick={() => setLinkAt(linkInsertion(draft.body, null))}><Link2 size={14} /> {tx('Verknüpfen')}</button>
            </section>
            <section><h3>{tx('Verknüpft von')}</h3>
              {incoming.length ? incoming.map((note) => <button key={note.id} type="button" onClick={() => selectNote(note.id)}>{note.title}</button>) : <p>{tx('Noch keine Rückverweise.')}</p>}
            </section>
          </div>
          <MemoryGitSourcePanel projectId={snapshot.project.id} noteId={selected.id} /></>}
        </> : <div className="feature-empty memory-empty"><BookOpen size={24} /><h3>{notes.length ? tx('Wähle eine Notiz') : tx('Deine erste Notiz')}</h3>
          <p>{notes.length ? tx('Wähle einen Titel, um die Notiz und ihre Verknüpfungen zu öffnen.') : tx('Halte eine Idee fest. Mit [[Notiztitel]] kannst du weitere Notizen verknüpfen.')}</p>
          <button className="secondary-button" type="button" onClick={() => beginNew()}>{t('Notiz anlegen')}</button></div>}
      </div>
    </div>
    </>}
    </FactSources.Provider>
  </div>;
}

export function MemoryGraph({ scope, selectedId, onSelect }: { scope: GraphScope; selectedId: string | null; onSelect: (id: string) => void }) {
  const tx = useWorkspaceText();
  const t = useMemoryText();
  const [viewport, setViewport] = useState<GraphViewport>({ ...DEFAULT_GRAPH_VIEWPORT });
  const [dragging, setDragging] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 560, height: 400 });
  const wheel = useRef<ReturnType<typeof graphWheel> | null>(null);
  const pan = useRef<{ frame: number; view: GraphViewport } | null>(null);
  const drag = useRef<{ pointerId: number; clientX: number; clientY: number; viewport: GraphViewport; scale: number } | null>(null);
  const [offsets, setOffsets] = useState<Record<string, { x: number; y: number }>>({});
  const nodeDrag = useRef<{ id: string; pointer: number; left: number; top: number; x: number; y: number; scale: number } | null>(null);
  const moved = useRef(false);
  const [hovered, setHovered] = useState<string | null>(null);
  function finishPan() {
    if (pan.current) { cancelAnimationFrame(pan.current.frame); setViewport(pan.current.view); pan.current = null; }
    drag.current = null;
    setDragging(false);
  }
  function reset() {
    wheel.current?.cancel();
    finishPan();
    setViewport({ ...DEFAULT_GRAPH_VIEWPORT }); setOffsets({}); setHovered(null);
    nodeDrag.current = null;
  }
  useEffect(reset, [scope.focused, scope.focused ? selectedId : null]);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const scroll = graphWheel(svg, (factor, pointer) => {
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      setViewport((current) => {
        const scale = Math.min(rect.width / current.width, rect.height / current.height);
        // Include the area outside a letterboxed viewBox. Clamping it makes
        // the cursor drift on narrow and very tall canvases.
        const x = .5 + (pointer.x - rect.left - rect.width / 2) / (current.width * scale);
        const y = .5 + (pointer.y - rect.top - rect.height / 2) / (current.height * scale);
        return zoomGraphViewport(current, factor, x, y);
      });
    });
    wheel.current = scroll;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width && entry.contentRect.height) {
        setCanvasSize({ width: entry.contentRect.width, height: entry.contentRect.height });
      }
    });
    observer?.observe(svg);
    return () => {
      observer?.disconnect();
      scroll.dispose();
      if (pan.current) cancelAnimationFrame(pan.current.frame);
      pan.current = null;
      wheel.current = null;
    };
  }, [scope.notes.length > 0]);
  const layout = useMemo(() => scope.focused ? layoutFocusedNotes(scope.notes)
    : layoutNetworkNotes(scope.notes, scope.edges), [scope]);
  const nodes = layout.map((node) => ({ ...node, ...offsets[node.id] }));
  const positions = new Map(nodes.map((node) => [node.id, node]));
  const focus = hovered ?? selectedId;
  const connected = new Set(scope.edges.flatMap((e) => e.from === focus ? [e.to] : e.to === focus ? [e.from] : []));
  const degree = new Map<string, number>();
  for (const edge of scope.edges) for (const id of [edge.from, edge.to]) degree.set(id, (degree.get(id) ?? 0) + 1);
  // Fill the most legible label slots first. A hovered node always gets its label.
  const rank = (id: string) => id === focus ? 3 : id === selectedId ? 2 : connected.has(id) ? 1 : 0;
  const labels = new Map<string, { x: number; y: number; text: string }>();
  const scale = Math.min(canvasSize.width / viewport.width, canvasSize.height / viewport.height);
  const font = Math.min(26, 13 / scale);
  const hit = Math.min(26, 17 / scale);
  const clearance = 10 / Math.pow(scale, .7);
  const occupied = nodes.map(({ x, y }) => ({ x, y, half: clearance, height: clearance }));
  for (const node of [...nodes].sort((a, b) => rank(b.id) - rank(a.id) || (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0))) {
    const text = node.title.length > 21 ? node.title.slice(0, 20) + '…' : node.title;
    const half = text.length * font * .29 + 6;
    const x = Math.max(half, Math.min(640 - half, node.x));
    const shift = clearance + font * .75;
    const options = [node.y + shift, node.y - shift].filter((y) => y >= font && y <= 400 - font);
    const y = options.find((y) => !occupied.some((block) =>
      Math.abs(block.x - x) < half + block.half && Math.abs(block.y - y) < font * .57 + block.height));
    if (y === undefined && rank(node.id) < 2) continue;
    const resolved = y ?? options[0] ?? node.y + shift;
    occupied.push({ x, y: resolved, half, height: font * .58 });
    labels.set(node.id, { x, y: resolved, text });
  }
  if (nodes.length === 0) return <div className="graph-empty">{t('Lege eine Notiz an, um den ersten Punkt zu sehen.')}</div>;
  return <div className="memory-graph-wrap">
    <div className="memory-graph-controls" role="group" aria-label={tx('Notizgraph steuern')}>
      <button type="button" aria-label={tx('Notizgraph vergrößern')} title={tx('Vergrößern')} onClick={() => { wheel.current?.cancel(); setViewport((current) => zoomGraphViewport(current, 1 / 1.25)); }}><ZoomIn size={15} /></button>
      <button type="button" aria-label={tx('Notizgraph verkleinern')} title={tx('Verkleinern')} onClick={() => { wheel.current?.cancel(); setViewport((current) => zoomGraphViewport(current, 1.25)); }}><ZoomOut size={15} /></button>
      <button type="button" aria-label={tx('Notizgraph einpassen')} title={tx('Einpassen')} onClick={reset}><RotateCcw size={14} /></button>
    </div>
    <svg ref={svgRef} className={`memory-graph${dragging ? ' dragging' : ''}`} viewBox={`${viewport.x} ${viewport.y} ${viewport.width} ${viewport.height}`} role="group" tabIndex={0} aria-label={tx('Wissensgraph mit {notes} Notizen und {links} Verweisen. Freie Fläche ziehen oder Mausrad zum Erkunden.').replace('{notes}', String(nodes.length)).replace('{links}', String(scope.edges.length))}
      onPointerDown={(event) => {
        if (event.target !== event.currentTarget || (event.button !== 0 && event.button !== 1)) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const scale = Math.min(rect.width / viewport.width, rect.height / viewport.height);
        if (!Number.isFinite(scale) || scale <= 0) return;
        drag.current = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, viewport, scale };
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start || start.pointerId !== event.pointerId) return;
        const view = panGraphViewport(start.viewport, (start.clientX - event.clientX) / start.scale, (start.clientY - event.clientY) / start.scale);
        if (pan.current) pan.current.view = view;
        else pan.current = { view, frame: requestAnimationFrame(() => {
          if (pan.current) setViewport(pan.current.view);
          pan.current = null;
        }) };
      }}
      onPointerUp={(event) => { if (drag.current?.pointerId === event.pointerId) { finishPan(); event.currentTarget.releasePointerCapture(event.pointerId); } }}
      onPointerCancel={finishPan} onLostPointerCapture={(event) => { if (drag.current?.pointerId === event.pointerId) finishPan(); }}
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        const vector = arrows[event.key];
        if (!vector && !['+', '-', '=', '0', 'Home'].includes(event.key)) return;
        event.preventDefault();
        wheel.current?.cancel();
        if (vector) setViewport((current) => panGraphViewport(current, vector[0] * 44 / scale, vector[1] * 44 / scale));
        else if (event.key === '0' || event.key === 'Home') reset();
        else setViewport((current) => zoomGraphViewport(current, event.key === '-' ? 1.25 : .8));
      }}>
    {scope.edges.map((edge) => {
      const from = positions.get(edge.from)!; const to = positions.get(edge.to)!;
      return <line key={`${edge.from}-${edge.to}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y}
        className={edge.from === focus || edge.to === focus ? 'graph-edge related' : 'graph-edge'} />;
    })}
    {nodes.map((node) => {
      const count = degree.get(node.id) ?? 0;
      const label = labels.get(node.id);
      const selected = selectedId === node.id;
      return <g key={node.id} className={`graph-node${selected ? ' selected' : ''}${connected.has(node.id) ? ' related' : ''}`}
        role="button" tabIndex={0} aria-pressed={selected} aria-label={tx('Notiz {title} öffnen').replace('{title}', () => node.title)}
        onPointerEnter={() => setHovered(node.id)} onPointerLeave={() => setHovered(null)}
        onFocus={() => setHovered(node.id)} onBlur={() => setHovered(null)}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          const rect = svgRef.current!.getBoundingClientRect();
          const scale = Math.min(rect.width / viewport.width, rect.height / viewport.height);
          if (!Number.isFinite(scale) || scale <= 0) return;
          moved.current = false;
          nodeDrag.current = { id: node.id, pointer: event.pointerId, left: event.clientX, top: event.clientY,
            x: node.x, y: node.y, scale };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = nodeDrag.current;
          if (!start || start.id !== node.id || start.pointer !== event.pointerId) return;
          const dx = event.clientX - start.left, dy = event.clientY - start.top;
          if (!moved.current && Math.hypot(dx, dy) < 4) return;
          moved.current = true;
          setOffsets((old) => ({ ...old, [node.id]: {
            x: Math.max(28, Math.min(612, start.x + dx / start.scale)),
            y: Math.max(30, Math.min(362, start.y + dy / start.scale)),
          } }));
        }}
        onLostPointerCapture={() => { nodeDrag.current = null; }}
        onClick={(event) => { if (!moved.current || event.detail === 0) onSelect(node.id); }}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(node.id); } }}>
        <title>{node.title}</title>
        <rect className="graph-hit" x={node.x - hit} y={node.y - hit} width={2 * hit} height={2 * hit} />
        <circle className="graph-point" cx={node.x} cy={node.y} r={(Math.min(8, 4.5 + Math.sqrt(count)) + (selected ? 1.5 : 0)) / Math.pow(scale, .7)} />
        {label && <text x={label.x} y={label.y} dominantBaseline="middle" textAnchor="middle"
          style={{ fontSize: font }}>{label.text}</text>}
      </g>;
    })}
    </svg>
  </div>;
}
