import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, RefreshCw } from 'lucide-react';
import type { CardDiffPreview, DiffLine, DiffScope, ReviewComment } from '../../shared/diff-review';
import { boardPreferenceStorage } from '../board-view-preference';
import { diffRows, fileTree, orderFiles, readDiffPreferences, saveDiffPreferences, treeOrder, type DiffPreferences } from '../diff-view-model';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { anchorKey, anchorOf, ReviewCommentForm, ReviewComments, ReviewDiffFile, type DiffAnchor } from './ReviewDiffFile';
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
  : /zu groß|enthält mehr als/.test(errorText(reason)) ? t('tooBig') : null;

export function ReviewCommentHistory({ comments, focusCommentId, previewAvailable, onPromote }: {
  comments: ReviewComment[]; focusCommentId?: string; previewAvailable: boolean; onPromote?: (comment: ReviewComment) => void;
}) {
  const language = useUiLanguage(), t = reviewDiffText(language);
  return comments.length ? <details className="review-diff-history" open={Boolean(focusCommentId && comments.some(item => item.id === focusCommentId))}>
    <summary>{t(previewAvailable ? 'outside' : 'history', comments.length)}</summary>
    <ReviewComments comments={comments} locale={languageLocale(language)} t={t} place onPromote={onPromote} />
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

export function ReviewDiffPanel({ cardId, projectId, focusComment }: { cardId: string; projectId?: string; focusComment?: { id: string; token: number } | null }) {
  const language = useUiLanguage(), locale = languageLocale(language);
  const t = useMemo(() => reviewDiffText(language), [language]);
  const [scope, setScope] = useState<DiffScope>('base');
  const [preferences, setPreferences] = useState(() => readDiffPreferences(boardPreferenceStorage()));
  const [preview, setPreview] = useState<CardDiffPreview | null | undefined>(undefined);
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [selected, setSelected] = useState<DiffAnchor | null>(null);
  const [contexts, setContexts] = useState<ReadonlyMap<string, DiffLine[] | 'loading' | 'tooLarge'>>(new Map());
  const [unfolded, setUnfolded] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  const [closed, setClosed] = useState<ReadonlySet<string>>(nothing);
  const [large, setLarge] = useState(false);
  const [width, setWidth] = useState(0);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [changed, setChanged] = useState(false);
  const request = useRef(0);
  const draft = useRef('');
  const seen = useRef(new Map<DiffScope, string>());
  const enlarge = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const reveal = useRef<string | null>(null);
  const { ignoreWhitespace, fold, wrap } = preferences;

  useEffect(() => { void load(); return () => { request.current += 1; }; }, [cardId, scope, ignoreWhitespace]);

  useLayoutEffect(() => {
    if (!focusComment || !comments.some(item => item.id === focusComment.id)) return;
    const target = document.getElementById(`review-comment-${focusComment.id}`);
    target?.focus();
    target?.scrollIntoView({ block: 'center' });
  }, [comments, preview, focusComment?.id, focusComment?.token]);

  async function load() {
    const id = ++request.current;
    setBusy(true); setError('');
    const [diff, saved] = await Promise.allSettled([window.studio.previewCardDiff(cardId, { scope, ignoreWhitespace }), window.studio.listReviewComments(cardId)]);
    if (id !== request.current) return;
    if (diff.status === 'fulfilled') {
      const next = diff.value, before = seen.current.get(scope);
      if (next) {
        if (before && before !== next.fingerprint) setChanged(true);
        seen.current.set(scope, next.fingerprint);
      }
      if (preview?.fingerprint !== next?.fingerprint) { setSelected(null); setUnfolded(new Map()); }
      setContexts(new Map());
      setPreview(next);
    } else { setPreview(null); setError(readable(diff.reason, t) ?? t('failed', errorText(diff.reason))); }
    if (saved.status === 'fulfilled') setComments(saved.value);
    else setError(t('commentsFailed', errorText(saved.reason)));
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
      const result = await window.studio.expandCardDiff({ cardId, scope: preview.scope, ignoreWhitespace: preview.ignoreWhitespace, fingerprint: preview.fingerprint, paths });
      if (id === request.current) mark(path => result.files.find(file => file.path === path)?.lines ?? 'tooLarge');
    } catch (reason) {
      if (id !== request.current) return;
      mark(() => undefined);
      setError(readable(reason, t) ?? t('failed', errorText(reason)));
    }
  }

  // New and deleted files are complete already, and a binary file has no lines.
  const incomplete = (path: string) => {
    const file = preview?.files.find(item => item.path === path);
    return Boolean(file && !file.binary && file.status !== 'added' && file.status !== 'deleted' && file.lines.some(line => line.kind === 'hunk') && !contexts.has(path));
  };
  useEffect(() => { if (preview && !fold) void expand(preview.files.map(file => file.path).filter(incomplete)); }, [preview, fold]);

  async function save(text: string) {
    if (saving || !preview || !selected) return;
    setSaving(true); setError('');
    try {
      await window.studio.createReviewComment({ cardId, fingerprint: preview.fingerprint, ...selected, body: text,
        view: { scope: preview.scope, ignoreWhitespace: preview.ignoreWhitespace } });
      setComments(await window.studio.listReviewComments(cardId));
      draft.current = ''; setSelected(null);
    } catch (reason) { setError(readable(reason, t) ?? errorText(reason)); }
    finally { setSaving(false); }
  }

  async function promote(comment: ReviewComment) {
    if (!projectId) return;
    setError(''); setNotice('');
    try {
      await window.studio.createReviewRuleFromComment({ projectId, sourceKind: 'diff', sourceId: comment.id });
      setNotice(t('promoted'));
    } catch (reason) { setError(errorText(reason)); }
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
    select: (anchor: DiffAnchor | null) => { if (!anchor) draft.current = ''; setSelected(anchor); },
    save: (text: string) => void save(text),
    promote: projectId ? (comment: ReviewComment) => void promote(comment) : undefined,
  };
  // Stable functions keep files without a change from being drawn again.
  const latest = useRef(actions); latest.current = actions;
  const canPromote = Boolean(projectId);
  const stable = useMemo<typeof actions>(() => ({
    toggle: (path, open) => latest.current.toggle(path, open), unfold: (path, id) => latest.current.unfold(path, id),
    select: anchor => latest.current.select(anchor), save: text => latest.current.save(text),
    promote: canPromote ? comment => latest.current.promote?.(comment) : undefined,
  }), [canPromote]);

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

  const canSplit = large && width >= SPLIT_WIDTH, split = canSplit && preferences.layout === 'split';
  const selectedVisible = selected && !closed.has(selected.filePath)
    && rows.get(selected.filePath)?.some(row => row.kind === 'line' && anchorKey(anchorOf(selected.filePath, row.line) ?? { ...selected, line: 0 }) === anchorKey(selected));
  const hidden = preview?.files.reduce((sum, file) => sum + file.hidden, 0) ?? 0;
  const subject = preview ? preview.head.subject : '';
  const summary = !preview ? '' : preview.scope === 'base' ? t('fromBase', preview.targetBranch ?? t('baseBranch'), preview.baseHead.slice(0, 8))
    : preview.scope === 'working' ? t('fromWorking', preview.sourceHead.slice(0, 8), subject)
      : t('fromCommit', preview.sourceHead.slice(0, 8), subject, new Date(preview.head.at).toLocaleString(locale));
  const check = (key: 'ignoreWhitespace' | 'fold' | 'wrap', label: string, title?: string) => <label className="review-diff-check" title={title}>
    <input type="checkbox" checked={preferences[key]} onChange={event => change({ [key]: event.target.checked })} />{label}</label>;

  const content = <div className="review-diff-content" ref={watchWidth} data-side={large && width >= SIDE_LIST_WIDTH && files.length > 1 || undefined} aria-busy={busy}>
    <div className="review-diff-tools">
      <label className="review-diff-scope">{t('scope')}<select value={scope} onChange={event => setScope(event.target.value as DiffScope)}>
        {(['base', 'working', 'commit'] as const).map(item => <option key={item} value={item}>{t(item)}</option>)}</select></label>
      <button type="button" className="secondary-button" disabled={busy} onClick={() => void load()}><RefreshCw size={14} aria-hidden="true" /> {t('refresh')}</button>
      {canSplit ? <div className="review-diff-choice" role="group" aria-label={t('layout')}>{(['split', 'unified'] as const).map(layout => <button type="button" key={layout}
        aria-pressed={preferences.layout === layout} onClick={() => change({ layout })}>{t(layout)}</button>)}</div> : null}
      <div className="review-diff-checks">{check('ignoreWhitespace', t('whitespace'), t('whitespaceHint'))}{check('fold', t('fold'))}{check('wrap', t('wrap'))}</div>
    </div>
    {busy ? <p className="review-diff-meta" role="status">{t('loading')}</p> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {notice ? <p className="inline-note" role="status">{notice}</p> : null}
    {changed && preview ? <p className="review-diff-warning" role="status">{t('changed')}</p> : null}
    {preview === null && !busy ? <p className="inline-note">{t('none')}</p> : null}
    {preview ? <>
      <p className="review-diff-meta">{summary}</p>
      {preview.scope !== 'base' ? <p className="review-diff-warning">{preview.scope === 'commit' && preview.sourceHead === preview.baseHead ? `${t('noOwnCommit')} ` : ''}{t('part')}</p> : null}
      {preview.ignoreWhitespace ? <p className="review-diff-hidden">{hidden ? t('hidden', hidden) : t('hiddenNone')}
        {hidden ? <button type="button" className="text-button" onClick={() => change({ ignoreWhitespace: false })}>{t('showAgain')}</button> : null}</p> : null}
      {preview.untracked.count ? <details className="review-diff-untracked"><summary>{t('untracked', preview.untracked.count)}</summary>
        <ul>{preview.untracked.paths.map(path => <li key={path}><bdi>{path}</bdi></li>)}
          {preview.untracked.count > preview.untracked.paths.length ? <li>{t('further', preview.untracked.count - preview.untracked.paths.length)}</li> : null}</ul></details> : null}
      {files.length ? <p className="review-diff-total"><strong>{t('files', files.length)}</strong> <span>{t('counts', files.reduce((sum, file) => sum + file.added, 0), files.reduce((sum, file) => sum + file.removed, 0))}</span></p>
        : <p className="inline-note">{t(preview.scope === 'base' ? 'emptyBase' : preview.scope === 'working' ? 'emptyWorking' : 'emptyCommit')}</p>}
      {files.length > 1 ? <ReviewDiffFileList files={files} tree={tree} preferences={preferences} t={t} onChange={change} onOpen={openFile} /> : null}
      <div className="review-diff-files-body" data-wrap={wrap || undefined}>{files.map(file => {
        const context = contexts.get(file.path);
        return <ReviewDiffFile key={file.path} file={file} rows={rows.get(file.path)!} split={split} wrap={wrap} closed={closed.has(file.path)}
          context={Array.isArray(context) ? 'ready' : context ?? null} comments={attached.get(file.path)} selected={selected?.filePath === file.path ? selected : null}
          draft={draft} busy={saving} locale={locale} t={t} actions={stable} />;
      })}</div>
      {selected && !selectedVisible ? <ReviewCommentForm anchor={selected} draft={draft} busy={saving} t={t} onSave={stable.save} onCancel={() => stable.select(null)} /> : null}
    </> : null}
    <ReviewCommentHistory comments={others} focusCommentId={focusComment?.id} previewAvailable={Boolean(preview)} onPromote={stable.promote} />
  </div>;

  return <section className="review-diff" aria-label={t('title')}>
    <div className="review-diff-head"><div><h4>{t('title')}</h4><p>{t('hint')}</p></div>
      <button ref={enlarge} type="button" className="secondary-button" onClick={() => setLarge(true)}><Maximize2 size={14} aria-hidden="true" /> {t('enlarge')}</button></div>
    {large ? <LargeView title={t('title')} close={t('close')} onClose={() => { setLarge(false); enlarge.current?.focus(); }}>{content}</LargeView> : content}
  </section>;
}
