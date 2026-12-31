import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, RefreshCw } from 'lucide-react';
import { isPicture, type CardDiffPreview, type CardDiffView, type CreateReviewComment, type DiffLine, type DiffPicture, type DiffPreview, type DiffScope, type ExpandCardDiff, type ExpandedCardDiff, type PictureFile, type ReviewComment } from '../../shared/diff-review';
import { boardPreferenceStorage } from '../board-view-preference';
import { diffRows, fileTree, orderFiles, readDiffPreferences, saveDiffPreferences, treeOrder, type DiffPreferences } from '../diff-view-model';
import { languageLocale } from '../language';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { anchorKey, anchorOf, ReviewCommentForm, ReviewComments, ReviewDiffFile, type DiffAnchor, type ShownPicture } from './ReviewDiffFile';
import { ReviewDiffFileList } from './ReviewDiffFileList';
import { reviewDiffText, type ReviewDiffCopy } from './review-diff-language';
import './review-diff.css';

/** Below this width two columns leave too little room for code. */
const SPLIT_WIDTH = 760;
const SIDE_LIST_WIDTH = 1060;
const nothing: ReadonlySet<string> = new Set();

const errorText = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))
  .replace(/^Error invoking remote method '[\w:-]+':\s*/, '').replace(/^Error:\s*/, '');
const isStale = (reason: unknown) => errorText(reason).includes('seit der Vorschau geändert');
const readable = (reason: unknown, t: ReviewDiffCopy) => isStale(reason) ? t('stale')
  : /zu groß|mehr als (?:60|1\.200) /.test(errorText(reason)) ? t('tooBig') : null;

export function ReviewCommentHistory({ comments, rules, focusCommentId, previewAvailable, onPromote }: {
  comments: ReviewComment[]; rules?: ReadonlySet<string>; focusCommentId?: string; previewAvailable: boolean; onPromote?: (comment: ReviewComment, talkOnly?: boolean) => void;
}) {
  const language = useUiLanguage(), t = reviewDiffText(language);
  return comments.length ? <details className="review-diff-history" open={Boolean(focusCommentId && comments.some(item => item.id === focusCommentId))}>
    <summary>{t(previewAvailable ? 'outside' : 'history', comments.length)}</summary>
    <ReviewComments comments={comments} rules={rules} locale={languageLocale(language)} t={t} place onPromote={onPromote} />
  </details> : null;
}

/** The card stays open behind it. Keys must not reach the card, which closes itself with Escape. */
function LargeView({ title, close, onClose, children }: { title: string; close: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { const element = dialog.current!; element.showModal(); return () => element.close?.(); }, []);
  return createPortal(<dialog ref={dialog} className="review-diff-window" aria-label={title} onKeyDown={(event: KeyboardEvent) => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}>
    <header><h2>{title}</h2><button type="button" className="secondary-button" onClick={onClose}>{close}</button></header>
    <div className="review-diff review-diff-window-body">{children}</div>
  </dialog>, document.body);
}

interface Comparison<P extends DiffPreview> {
  title: string;
  hint: string;
  /** Both stay the same for the same work. A new one is read at once. */
  source: { read: (view: CardDiffView) => Promise<P | null>; expand: (input: Omit<ExpandCardDiff, 'cardId'>) => Promise<ExpandedCardDiff>;
    /** Missing where only the name of a picture is known. */ pictures?: (input: Omit<ExpandCardDiff, 'cardId'>) => Promise<DiffPicture[]> };
  /** What can be compared, with its name. There is no choice for a single one. */
  scopes: (readonly [DiffScope, string])[];
  describe: (preview: P) => { summary: string; warning: string | null; empty: string; missing?: ReactNode };
  /** Words for a failure this view does not know. */
  explain?: (reason: unknown) => string;
  /** The comparison on screen, or `null` once it can no longer be read. */
  onShown?: (preview: P | null) => void;
  onDraftChange?: (dirty: boolean) => void;
  comments?: { list: () => Promise<ReviewComment[]>; create: (input: Omit<CreateReviewComment, 'cardId'>) => Promise<unknown>;
    promote?: (comment: ReviewComment, talkOnly?: boolean) => Promise<unknown>; /** Comments that are rules of the project already. */ rules?: () => Promise<string[]>;
    focus?: { id: string; token: number } | null };
  ref?: Ref<{ showAll: () => void }>;
}

const noPictures: ReadonlyMap<string, ShownPicture> = new Map();
/** The pictures of a comparison live as long as it is on screen. */
function usePictures(preview: DiffPreview | null | undefined, source: Comparison<DiffPreview>['source']): ReadonlyMap<string, ShownPicture> {
  const [shown, setShown] = useState(noPictures);
  useEffect(() => {
    const paths = source.pictures && preview ? preview.files.filter(file => file.binary && isPicture(file.path)).map(file => file.path) : [];
    if (!preview || !paths.length) return;
    const { scope, ignoreWhitespace, fingerprint } = preview, addresses: string[] = [];
    let current = true;
    const address = (file: PictureFile | null) => file && (addresses.push(URL.createObjectURL(new Blob([file.bytes], { type: file.type }))), addresses.at(-1)!);
    void source.pictures!({ scope, ignoreWhitespace, fingerprint, paths }).catch(() => []).then(found => {
      if (!current) return;
      const known = new Map(found.map(({ path, before, after }) => [path, { before: address(before), after: address(after) }]));
      setShown(new Map(paths.map(path => [path, known.get(path) ?? null])));
    });
    return () => { current = false; setShown(noPictures); for (const item of addresses) URL.revokeObjectURL(item); };
  }, [preview, source]);
  return shown;
}

/** Reads and shows a comparison, whether it belongs to a card or to a result from the team. */
export function DiffComparison<P extends DiffPreview>({ title, hint, source, scopes, describe, explain, onShown, onDraftChange, comments: notes, ref }: Comparison<P>) {
  const language = useUiLanguage(), locale = languageLocale(language);
  const t = useMemo(() => reviewDiffText(language), [language]);
  const [scope, setScope] = useState<DiffScope>('base');
  const [preferences, setPreferences] = useState(() => readDiffPreferences(boardPreferenceStorage()));
  const [preview, setPreview] = useState<P | null | undefined>(undefined);
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [editor, setEditor] = useState<{ anchor: DiffAnchor; fingerprint: string; scope: DiffScope; ignore: boolean } | null>(null);
  const selected = editor && editor.fingerprint === preview?.fingerprint && editor.scope === preview.scope
    && editor.ignore === preview.ignoreWhitespace ? editor.anchor : null;
  const [dirty, setDirty] = useState(false);
  const [showOrigin, setShowOrigin] = useState(false);
  const [contexts, setContexts] = useState<ReadonlyMap<string, DiffLine[] | 'loading' | 'tooLarge'>>(new Map());
  const [unfolded, setUnfolded] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  const [closed, setClosed] = useState<ReadonlySet<string>>(nothing);
  const [large, setLarge] = useState(false);
  const [width, setWidth] = useState(0);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [rules, setRules] = useState<ReadonlySet<string>>(nothing);
  const [changed, setChanged] = useState(false);
  const request = useRef(0);
  const draft = useRef('');
  // A line editor may move between the inline and enlarged views without losing the draft.
  useLayoutEffect(() => { onDraftChange?.(dirty); }, [onDraftChange, dirty]);
  useLayoutEffect(() => () => onDraftChange?.(false), [onDraftChange]);
  function clearDraft() {
    draft.current = '';
    setDirty(false); setShowOrigin(false); setEditor(null);
  }
  const seen = useRef(new Map<DiffScope, string>());
  const enlarge = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const reveal = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusComment = notes?.focus;
  const { ignoreWhitespace, fold, wrap } = preferences;
  const pictures = usePictures(preview, source);

  useEffect(() => { void load(); return () => { request.current += 1; }; }, [source, scope, ignoreWhitespace]);

  useImperativeHandle(ref, () => ({ showAll: () => {
    if (scope === 'base' && !ignoreWhitespace) void load();
    else { setScope('base'); change({ ignoreWhitespace: false }); }
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'start' });
  } }));

  useLayoutEffect(() => {
    if (!focusComment || !comments.some(item => item.id === focusComment.id)) return;
    const target = document.getElementById(`review-comment-${focusComment.id}`);
    target?.focus();
    target?.scrollIntoView({ block: 'center' });
  }, [comments, preview, focusComment?.id, focusComment?.token]);

  async function load() {
    const id = ++request.current;
    setBusy(true); setError('');
    const [diff, saved, known] = await Promise.allSettled([source.read({ scope, ignoreWhitespace }), notes?.list() ?? [], notes?.rules?.() ?? []]);
    if (id !== request.current) return;
    if (diff.status === 'fulfilled') {
      const next = diff.value, before = seen.current.get(scope);
      if (next) {
        if (before && before !== next.fingerprint) setChanged(true);
        seen.current.set(scope, next.fingerprint);
      }
      if (preview?.fingerprint !== next?.fingerprint) {
        if (!draft.current.trim()) clearDraft();
        setUnfolded(new Map());
      }
      setContexts(new Map());
      setPreview(next); onShown?.(next);
    } else { setPreview(null); onShown?.(null); setError(readable(diff.reason, t) ?? explain?.(diff.reason) ?? t('failed', shownFailure(language, diff.reason))); }
    if (saved.status === 'fulfilled') setComments(saved.value);
    else setError(t('commentsFailed', shownFailure(language, saved.reason)));
    if (known.status === 'fulfilled') setRules(new Set(known.value));
    setBusy(false);
  }

  function change(next: Partial<DiffPreferences>) {
    const all = { ...preferences, ...next };
    setPreferences(all); saveDiffPreferences(boardPreferenceStorage(), all);
    if ('fold' in next) setUnfolded(new Map());
  }

  async function expand(paths: string[]) {
    if (!preview || !paths.length) return;
    const id = request.current;
    const mark = (value: (path: string) => DiffLine[] | 'loading' | 'tooLarge' | undefined) => setContexts(old => {
      const next = new Map(old);
      for (const path of paths) { const state = value(path); if (state) next.set(path, state); else next.delete(path); }
      return next;
    });
    mark(() => 'loading'); setError('');
    try {
      const result = await source.expand({ scope: preview.scope, ignoreWhitespace: preview.ignoreWhitespace, fingerprint: preview.fingerprint, paths });
      if (id === request.current) mark(path => result.files.find(file => file.path === path)?.lines ?? 'tooLarge');
    } catch (reason) {
      if (id !== request.current) return;
      mark(() => undefined);
      setError(readable(reason, t) ?? explain?.(reason) ?? t('failed', shownFailure(language, reason)));
    }
  }

  // New and deleted files are complete already, and a binary file has no lines.
  const incomplete = (path: string) => {
    const file = preview?.files.find(item => item.path === path);
    return Boolean(file && !file.binary && file.status !== 'added' && file.status !== 'deleted' && file.lines.some(line => line.kind === 'hunk') && !contexts.has(path));
  };
  useEffect(() => { if (preview && !fold) void expand(preview.files.map(file => file.path).filter(incomplete)); }, [preview, fold]);

  const checking = busy || scope !== preview?.scope || ignoreWhitespace !== preview?.ignoreWhitespace;
  async function save(text: string) {
    if (saving || checking || !notes || !preview || !selected) return;
    setSaving(true); setError('');
    try {
      await notes.create({ fingerprint: preview.fingerprint, ...selected, body: text,
        view: { scope: preview.scope, ignoreWhitespace: preview.ignoreWhitespace } });
      // A failed refresh must never offer to submit an already saved comment again.
      clearDraft();
      try { setComments(await notes.list()); }
      catch { setError(t('commentSavedRefresh')); }
    } catch (reason) { setError(readable(reason, t) ?? shownFailure(language, reason)); }
    finally { setSaving(false); }
  }

  async function promote(comment: ReviewComment, talkOnly?: boolean) {
    setError('');
    try {
      await notes!.promote!(comment, talkOnly);
      setRules(old => new Set(old).add(comment.id));
      // The button is gone, so the keyboard goes on at its comment.
      document.getElementById(`review-comment-${comment.id}`)?.focus({ preventScroll: true });
    } catch (reason) { setError(shownFailure(language, reason)); }
  }

  const actions = {
    toggle: (path: string, open: boolean) => setClosed(old => {
      if (old.has(path) !== open) return old;
      const next = new Set(old);
      if (open) next.delete(path); else next.add(path);
      return next;
    }),
    unfold: (path: string, id: string) => {
      reveal.current = anchorKey({ filePath: path, side: 'new', line: Number(id) });
      setUnfolded(old => new Map(old).set(path, new Set([...old.get(path) ?? [], id])));
      if (incomplete(path)) void expand([path]);
    },
    show: (path: string) => void expand([path]),
    select: (anchor: DiffAnchor | null) => {
      if (saving) return;
      if (!anchor) { clearDraft(); return; }
      if (!preview || busy) return;
      if (editor && draft.current.trim()) {
        setShowOrigin(!selected || anchorKey(selected) !== anchorKey(anchor));
        body.current?.querySelector<HTMLTextAreaElement>('.review-diff-form textarea')?.focus();
        return;
      }
      setEditor({ anchor, fingerprint: preview.fingerprint, scope: preview.scope, ignore: preview.ignoreWhitespace });
      setShowOrigin(false);
    },
    save: (text: string) => void save(text),
    promote: notes?.promote ? (comment: ReviewComment, talkOnly?: boolean) => void promote(comment, talkOnly) : undefined,
  };
  // Stable functions keep files without a change from being drawn again.
  const latest = useRef(actions); latest.current = actions;
  const canComment = Boolean(notes), canPromote = Boolean(notes?.promote);
  const stable = useMemo(() => ({
    toggle: (path: string, open: boolean) => latest.current.toggle(path, open), unfold: (path: string, id: string) => latest.current.unfold(path, id),
    show: (path: string) => latest.current.show(path), draftChange: setDirty,
    select: canComment ? (anchor: DiffAnchor | null) => latest.current.select(anchor) : undefined, save: (text: string) => latest.current.save(text),
    promote: canPromote ? (comment: ReviewComment, talkOnly?: boolean) => latest.current.promote?.(comment, talkOnly) : undefined,
  }), [canComment, canPromote]);

  const watchWidth = useCallback((node: HTMLDivElement | null) => {
    body.current = node;
    if (!node) return;
    const measure = () => setWidth(node.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const tree = useMemo(() => preview && preferences.list === 'tree' ? fileTree(preview.files, preferences.sort) : null, [preview, preferences.list, preferences.sort]);
  const files = useMemo(() => tree ? treeOrder(tree) : orderFiles(preview?.files ?? [], preferences.sort), [preview, tree, preferences.sort]);
  const rows = useMemo(() => new Map((preview?.files ?? []).map(file => {
    const context = contexts.get(file.path);
    return [file.path, diffRows(file.lines, Array.isArray(context) ? context : null, fold, unfolded.get(file.path) ?? nothing)];
  })), [preview, contexts, fold, unfolded]);
  const [attached, others] = useMemo(() => {
    const visible = new Set([...rows].flatMap(([path, items]) => items.flatMap(row => {
      const anchor = row.kind === 'line' ? anchorOf(path, row.line) : null;
      return anchor ? [anchorKey(anchor)] : [];
    })));
    const byFile = new Map<string, ReviewComment[]>(), rest: ReviewComment[] = [];
    for (const item of comments) {
      if (item.fingerprint !== preview?.fingerprint || !visible.has(anchorKey(item)) || closed.has(item.filePath)) rest.push(item);
      else byFile.set(item.filePath, [...byFile.get(item.filePath) ?? [], item]);
    }
    return [byFile, rest];
  }, [comments, preview, rows, closed]);

  useLayoutEffect(() => {
    if (!reveal.current) return;
    const target = [...body.current?.querySelectorAll<HTMLElement>('[data-anchor]') ?? []].find(item => item.dataset.anchor === reveal.current);
    if (target) { reveal.current = null; target.focus({ preventScroll: true }); }
  }, [rows]);

  function openFile(path: string) {
    const details = [...body.current?.querySelectorAll<HTMLDetailsElement>('.review-diff-file') ?? []].find(item => item.dataset.path === path);
    if (!details) return;
    stable.toggle(path, true);
    details.scrollIntoView({ block: 'start' });
    details.querySelector('summary')?.focus({ preventScroll: true });
  }

  const canSplit = width >= SPLIT_WIDTH, split = canSplit && preferences.layout === 'split';
  const selectedVisible = selected && !closed.has(selected.filePath)
    && rows.get(selected.filePath)?.some(row => row.kind === 'line' && anchorKey(anchorOf(selected.filePath, row.line) ?? { ...selected, line: 0 }) === anchorKey(selected));
  const hidden = preview?.files.reduce((sum, file) => sum + file.hidden, 0) ?? 0;
  const words = preview ? describe(preview) : null;
  const check = (key: 'ignoreWhitespace' | 'fold' | 'wrap', label: string, title?: string) => <label className="review-diff-check" title={title}>
    <input type="checkbox" checked={preferences[key]} onChange={event => change({ [key]: event.target.checked })} />{label}</label>;

  const blank = Boolean(notes) && preview === null && !busy && !error;
  // Without a file there is nothing to arrange. Hidden spaces could still be the reason for that.
  const bare = Boolean(preview) && !files.length && !preferences.ignoreWhitespace;
  const content = <div className="review-diff-content" ref={watchWidth} data-side={large && width >= SIDE_LIST_WIDTH && files.length > 1 || undefined} aria-busy={busy}>
    {!blank && <div className="review-diff-tools">
      {scopes.length > 1 ? <label className="review-diff-scope">{t('scope')}<select value={scope} onChange={event => setScope(event.target.value as DiffScope)}>
        {scopes.map(([item, name]) => <option key={item} value={item}>{name}</option>)}</select></label> : null}
      <button type="button" className="secondary-button" disabled={busy} onClick={() => void load()}><RefreshCw size={14} aria-hidden="true" /> {t('refresh')}</button>
      {canSplit && !bare ? <div className="review-diff-choice" role="group" aria-label={t('layout')}>{(['split', 'unified'] as const).map(layout => <button type="button" key={layout}
        aria-pressed={preferences.layout === layout} onClick={() => change({ layout })}>{t(layout)}</button>)}</div> : null}
      {bare ? null : <div className="review-diff-checks">{check('ignoreWhitespace', t('whitespace'), t('whitespaceHint'))}{check('fold', t('fold'))}{check('wrap', t('wrap'))}</div>}
    </div>}
    {busy ? <p className="review-diff-meta" role="status">{t('loading')}</p> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {/* After an adoption the comparison is empty, and nothing is left to look at again. */}
    {changed && words && notes && (files.length || words.missing) ? <p className="review-diff-warning" role="status">{t('changed')}</p> : null}
    {editor && dirty && !selected && <div>
      <p className="review-diff-warning" role="status">{t('draftChanged')}</p>
      <ReviewCommentForm anchor={editor.anchor} draft={draft} busy={saving} stale t={t} onSave={stable.save}
        onDraftChange={setDirty} onCancel={() => actions.select(null)} />
    </div>}
    {showOrigin && selected && dirty && <p className="review-diff-warning" role="status">{t('draftHere')}</p>}
    {preview === null && !busy && notes ? <p className="review-diff-meta">{t('none')}</p> : null}
    {preview && words ? <>
      <p className="review-diff-meta">{words.summary}</p>
      {words.warning ? <p className="review-diff-warning">{words.warning}</p> : null}
      {preview.ignoreWhitespace ? <p className="review-diff-hidden">{hidden ? t('hidden', hidden) : t('hiddenNone')}
        {hidden ? <button type="button" className="text-button" onClick={() => change({ ignoreWhitespace: false })}>{t('showAgain')}</button> : null}</p> : null}
      {words.missing}
      {files.length ? <p className="review-diff-total"><strong>{t('files', files.length)}</strong> <span>{t('counts', files.reduce((sum, file) => sum + file.added, 0), files.reduce((sum, file) => sum + file.removed, 0))}</span></p>
        : <p className="inline-note">{words.empty}</p>}
      {files.length > 1 ? <ReviewDiffFileList files={files} tree={tree} preferences={preferences} t={t} onChange={change} onOpen={openFile} /> : null}
      <div className="review-diff-files-body" data-wrap={wrap || undefined}>{files.map(file => {
        const context = contexts.get(file.path);
        return <ReviewDiffFile key={file.path} file={file} rows={rows.get(file.path)!} split={split} wrap={wrap} closed={closed.has(file.path)}
          context={Array.isArray(context) ? 'ready' : context ?? null} picture={pictures.get(file.path)} comments={attached.get(file.path)} rules={rules} selected={selected?.filePath === file.path ? selected : null}
          draft={draft} busy={saving} checking={checking && selected?.filePath === file.path} locale={locale} t={t} actions={stable} />;
      })}</div>
      {selected && !selectedVisible ? <ReviewCommentForm anchor={selected} draft={draft} busy={saving} checking={checking} t={t} onSave={stable.save} onDraftChange={setDirty} onCancel={() => actions.select(null)} /> : null}
    </> : null}
    <ReviewCommentHistory comments={others} rules={rules} focusCommentId={focusComment?.id} previewAvailable={Boolean(preview)} onPromote={stable.promote} />
  </div>;

  return <section className="review-diff" aria-label={title}>
    <div className="review-diff-head"><div><h4 ref={heading} tabIndex={-1}>{title}</h4>{!blank && hint ? <p>{hint}</p> : null}</div>
      {blank ? <button type="button" className="icon-button" aria-label={t('refresh')} title={t('refresh')} onClick={() => void load()}><RefreshCw size={15} aria-hidden="true" /></button>
        : <button ref={enlarge} type="button" className="secondary-button" onClick={() => setLarge(true)}><Maximize2 size={14} aria-hidden="true" /> {t('enlarge')}</button>}</div>
    {large ? <LargeView title={title} close={t('close')} onClose={() => { setLarge(false); enlarge.current?.focus(); }}>{content}</LargeView> : content}
  </section>;
}

export function ReviewDiffPanel({ cardId, projectId, round, focusComment, ref, onShown, onDraftChange }: { cardId: string; projectId?: string; /** A new key rereads the comparison in place, keeping unsaved comments. */ round?: number | string; focusComment?: { id: string; token: number } | null;
  onDraftChange?: (dirty: boolean) => void;
  ref?: Ref<{ showAll: () => void }>; onShown?: (preview: CardDiffPreview | null) => void }) {
  const language = useUiLanguage(), t = reviewDiffText(language);
  const source = useMemo(() => ({
    read: (view: CardDiffView) => window.studio.previewCardDiff(cardId, view),
    expand: (input: Omit<ExpandCardDiff, 'cardId'>) => window.studio.expandCardDiff({ cardId, ...input }),
  }), [cardId, round]);
  const describe = ({ scope, sourceHead, baseHead, targetBranch, head, untracked }: CardDiffPreview) => ({
    summary: scope === 'base' ? t('fromBase', targetBranch ?? t('baseBranch'), baseHead.slice(0, 8))
      : scope === 'working' ? t('fromWorking', sourceHead.slice(0, 8), head.subject)
        : t('fromCommit', sourceHead.slice(0, 8), head.subject, new Date(head.at).toLocaleString(languageLocale(language))),
    warning: scope === 'base' ? null : `${scope === 'commit' && sourceHead === baseHead ? `${t('noOwnCommit')} ` : ''}${t('part')}`,
    empty: t(scope === 'base' ? 'emptyBase' : scope === 'working' ? 'emptyWorking' : 'emptyCommit'),
    missing: untracked.count ? <details className="review-diff-untracked"><summary>{t('untracked', untracked.count)}</summary>
      <ul>{untracked.paths.map(path => <li key={path}><bdi>{path}</bdi></li>)}
        {untracked.count > untracked.paths.length ? <li>{t('further', untracked.count - untracked.paths.length)}</li> : null}</ul></details> : null,
  });
  return <DiffComparison ref={ref} title={t('title')} hint={t('hint')} source={source} describe={describe} onShown={onShown} onDraftChange={onDraftChange}
    scopes={(['base', 'working', 'commit'] as const).map(item => [item, t(item)] as const)}
    comments={{ list: () => window.studio.listReviewComments(cardId), create: input => window.studio.createReviewComment({ cardId, ...input }), focus: focusComment,
      promote: projectId ? (comment, talkOnly) => window.studio.createReviewRuleFromComment({ projectId, sourceKind: 'diff', sourceId: comment.id, ...(talkOnly !== undefined && { talkOnly }) }) : undefined,
      rules: projectId ? async () => (await window.studio.reviewRules(projectId)).flatMap(rule => rule.sourceKind === 'diff' ? [rule.sourceId] : []) : undefined }} />;
}
