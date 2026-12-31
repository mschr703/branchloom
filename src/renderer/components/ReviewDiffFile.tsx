import { memo, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { Check, MessageSquarePlus } from 'lucide-react';
import type { CardDiffFile, DiffLine, DiffSide, ReviewComment } from '../../shared/diff-review';
import { fileSize } from '../file-size';
import { useUiLanguage } from '../ui-language';
import { splitRows, textColumns, type DiffFoldRow, type DiffLineRow, type DiffRow } from '../diff-view-model';
import type { ReviewDiffCopy } from './review-diff-language';
import { RulePromotion } from './RuleAim';

export type DiffAnchor = { filePath: string; side: DiffSide; line: number };

/** Unchanged lines belong to the new side. */
export const anchorOf = (filePath: string, line: DiffLine): DiffAnchor | null => line.kind === 'removed' && line.oldLine !== null
  ? { filePath, side: 'old', line: line.oldLine }
  : (line.kind === 'added' || line.kind === 'context') && line.newLine !== null
    ? { filePath, side: 'new', line: line.newLine } : null;
export const anchorKey = ({ filePath, side, line }: DiffAnchor) => `${filePath}\0${side}\0${line}`;

const signs: Partial<Record<DiffLine['kind'], string>> = { added: '+', removed: '−' };

export function ReviewComments({ comments, rules, locale, t, place, onPromote }: {
  comments: ReviewComment[]; locale: string; t: ReviewDiffCopy; place?: boolean; onPromote?: (comment: ReviewComment, talkOnly?: boolean) => void;
  /** Comments that are rules of the project already. */
  rules?: ReadonlySet<string>;
}) {
  return comments.map(item => <div className="review-diff-comment" id={`review-comment-${item.id}`} tabIndex={-1} key={item.id}>
    <span>{place ? `${item.filePath} · ${t(item.side === 'new' ? 'newLine' : 'oldLine', String(item.line))} · ` : ''}{new Date(item.createdAt).toLocaleString(locale)}</span>
    <p>{item.body}</p>
    {rules?.has(item.id) ? <span className="review-diff-rule"><Check size={13} aria-hidden="true" />{t('isRule')}</span>
      : onPromote ? <RulePromotion label={t('promote')} onPromote={talkOnly => onPromote(item, talkOnly)} /> : null}
  </div>);
}

/** Keeps its own text while typing, so that a long comparison is not drawn again for every letter. */
export function ReviewCommentForm({ anchor, draft, busy, stale = false, checking = false, t, onSave, onCancel, onDraftChange }: {
  stale?: boolean; checking?: boolean; onDraftChange?: (dirty: boolean) => void;
  anchor: DiffAnchor; draft: RefObject<string>; busy: boolean; t: ReviewDiffCopy; onSave: (body: string) => void; onCancel: () => void;
}) {
  const [body, setBody] = useState(draft.current);
  return <form className="review-diff-form" onSubmit={event => { event.preventDefault(); if (body.trim() && !busy && !stale && !checking) onSave(body.trim()); }}>
    <label>{t(anchor.side === 'new' ? 'commentNew' : 'commentOld', anchor.filePath, String(anchor.line))}
      <textarea autoFocus readOnly={stale} rows={3} maxLength={2_000} value={body} disabled={busy} placeholder={t('placeholder')}
        onChange={event => {
          const value = event.target.value;
          if (!!value.trim() !== !!draft.current.trim()) onDraftChange?.(!!value.trim());
          draft.current = value; setBody(value);
        }} /></label>
    <div><button className="secondary-button" type="button" disabled={busy} onClick={onCancel}>{t('cancel')}</button>
      <button className="primary-button" type="submit" disabled={busy || stale || checking || !body.trim()}>{t('save')}</button></div>
  </form>;
}

export function FileFacts({ file, t }: { file: CardDiffFile; t: ReviewDiffCopy }) {
  const language = useUiLanguage(), sizes = [file.size?.before ?? null, file.size?.after ?? null].flatMap(bytes => bytes === null ? [] : [fileSize(language, bytes)]);
  return <span className="review-diff-facts">
    <span className="review-diff-status" data-status={file.status}>{t(file.status)}</span>
    {sizes[1] && sizes[0] !== sizes[1] ? <span><span className="sr-only">{t('sizes', sizes[0]!, sizes[1])}</span><span aria-hidden="true">{sizes.join(' → ')}</span></span> : sizes[0] && <span>{sizes[0]}</span>}
    {!file.binary && <span className="review-diff-counts" title={t('counts', file.added, file.removed)}>
      <span className="sr-only">{t('counts', file.added, file.removed)}</span>
      <span aria-hidden="true" data-kind="added">+{file.added}</span> <span aria-hidden="true" data-kind="removed">−{file.removed}</span></span>}
  </span>;
}

/** Addresses of the pictures of a file. `null` once it is clear that there is none to show. */
export type ShownPicture = { before: string | null; after: string | null } | null;

function Pictures({ path, picture: { before, after }, t }: { path: string; picture: NonNullable<ShownPicture>; t: ReviewDiffCopy }) {
  const both = before !== null && after !== null;
  return <div className="review-diff-pictures">{([['before', before], ['after', after]] as const).map(([side, address]) => address !== null && <figure key={side}>
    {both && <figcaption>{t(side)}</figcaption>}<img src={address} alt={both ? t(side === 'before' ? 'pictureBefore' : 'pictureAfter', path) : path} loading="lazy" decoding="async" /></figure>)}</div>;
}

interface Props {
  file: CardDiffFile;
  rows: DiffRow[];
  split: boolean;
  wrap: boolean;
  closed: boolean;
  context: 'loading' | 'tooLarge' | 'ready' | null;
  comments: ReviewComment[] | undefined;
  /** Missing for everything that is no picture, and while it is still being read. */
  picture?: ShownPicture;
  rules: ReadonlySet<string>;
  selected: DiffAnchor | null;
  draft: RefObject<string>;
  busy: boolean;
  checking?: boolean;
  locale: string;
  t: ReviewDiffCopy;
  actions: {
    toggle: (path: string, open: boolean) => void;
    unfold: (path: string, id: string) => void;
    /** Reads a file that was left out because of its length. */
    show: (path: string) => void;
    /** Missing where nobody can comment. */
    select?: (anchor: DiffAnchor | null) => void;
    save: (body: string) => void;
    draftChange?: (dirty: boolean) => void;
    promote?: (comment: ReviewComment, talkOnly?: boolean) => void;
  };
}

export const ReviewDiffFile = memo(function ReviewDiffFile({ file, rows, split, wrap, closed, context, picture, comments = [], rules, selected, draft, busy, checking, locale, t, actions }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const columns = useMemo(() => rows.reduce((most, row) => row.kind === 'line' ? Math.max(most, textColumns(row.line.text)) : most, 0), [rows]);
  const pairs = useMemo(() => split ? splitRows(rows) : null, [rows, split]);

  function gutter(line: DiffLine, numbers: (number | null)[], commentable: boolean) {
    const anchor = anchorOf(file.path, line);
    const content = numbers.map((value, index) => <span key={index}>{value ?? ''}</span>);
    const { select } = actions;
    if (!anchor || !commentable) return <span className="review-diff-gutter">{content}</span>;
    // The focus moves here when the lines open.
    if (!select) return <span className="review-diff-gutter" data-anchor={anchorKey(anchor)} tabIndex={-1}>{content}</span>;
    return <button type="button" className="review-diff-gutter" data-anchor={anchorKey(anchor)} aria-pressed={selected !== null && anchorKey(selected) === anchorKey(anchor)}
      aria-label={t(anchor.side === 'new' ? 'commentNew' : 'commentOld', file.path, String(anchor.line))}
      onClick={event => { event.stopPropagation(); select(anchor); }}>{content}<MessageSquarePlus size={13} aria-hidden="true" /></button>;
  }

  function code(row: DiffLineRow, numbers: (number | null)[], commentable = true) {
    const { select } = actions, anchor = commentable && select ? anchorOf(file.path, row.line) : null;
    // Marking text to copy it must not open the comment field.
    return <div className={`review-diff-line ${row.line.kind}`} onClick={anchor ? () => { if (!window.getSelection()?.toString()) select!(anchor); } : undefined}>
      {gutter(row.line, numbers, commentable)}<span className="review-diff-sign">{signs[row.line.kind] ?? ''}</span>
      <code><span>{row.line.text}</span></code>{row.noEnd ? <small>{t('noEnd')}</small> : null}
    </div>;
  }

  function below(...lines: (DiffLineRow | null)[]) {
    const keys = new Set(lines.flatMap(row => { const anchor = row && anchorOf(file.path, row.line); return anchor ? [anchorKey(anchor)] : []; }));
    const attached = comments.filter(item => keys.has(anchorKey(item)));
    return <>{attached.length ? <ReviewComments comments={attached} rules={rules} locale={locale} t={t} onPromote={actions.promote} /> : null}
      {selected && keys.has(anchorKey(selected)) ? <ReviewCommentForm anchor={selected} draft={draft} busy={busy} checking={checking} t={t} onSave={actions.save} onDraftChange={actions.draftChange} onCancel={() => actions.select?.(null)} /> : null}</>;
  }

  function fold(row: DiffFoldRow) {
    const name = row.count === null ? t('rest') : t('folded', row.count);
    const label = <>{name}{row.heading ? <code>{row.heading}</code> : null}</>;
    return context === 'tooLarge' ? <p className="review-diff-fold" key={`fold:${row.id}`}>{label} · {t('tooLong')}</p>
      : <button type="button" className="review-diff-fold" key={`fold:${row.id}`} disabled={context === 'loading'} onClick={() => actions.unfold(file.path, row.id)}>{label}</button>;
  }

  const unread = file.left && !rows.length && context !== 'tooLarge';
  const empty = rows.length ? null : t(file.left ? 'tooLongToShow' : file.binary ? picture === null ? 'noPicture' : 'binary' : file.status === 'mode' ? 'modeOnly' : file.status === 'conflict' ? 'conflictHint' : file.hidden ? 'onlyWhitespace' : 'blank');
  return <details className="review-diff-file" data-path={file.path} open={!closed} onToggle={event => actions.toggle(file.path, event.currentTarget.open)}>
    <summary><bdi>{file.path}</bdi><FileFacts file={file} t={t} /></summary>
    {closed ? null : unread ? <button type="button" className="review-diff-fold" disabled={context === 'loading'} onClick={() => actions.show(file.path)}>{t('showLeft', file.added + file.removed)}</button>
      : picture ? <Pictures path={file.path} picture={picture} t={t} /> : empty ? <p className="review-diff-empty">{empty}</p> : <div className="review-diff-lines" style={{ '--columns': columns } as CSSProperties} data-split={split || undefined}
      onWheel={event => { if (scroller.current && Math.abs(event.deltaX) > Math.abs(event.deltaY)) scroller.current.scrollLeft += event.deltaX; }}>
      {file.status === 'conflict' ? <p className="review-diff-empty">{t('conflictHint')}</p> : null}
      {pairs ? pairs.map((pair, index) => 'kind' in pair ? fold(pair) : <div key={index}>
        <div className="review-diff-pair">
          {pair.left ? code(pair.left, [pair.left.line.oldLine], pair.left.line.kind === 'removed') : <div className="review-diff-line absent" />}
          {pair.right ? code(pair.right, [pair.right.line.newLine]) : <div className="review-diff-line absent" />}
        </div>{below(pair.left, pair.right === pair.left ? null : pair.right)}</div>)
        : rows.map((row, index) => row.kind === 'fold' ? fold(row) : <div key={index}>{code(row, [row.line.oldLine, row.line.newLine])}{below(row)}</div>)}
      {wrap ? null : <div className="review-diff-scroll" ref={scroller}
        onScroll={event => event.currentTarget.parentElement!.style.setProperty('--shift', `${-event.currentTarget.scrollLeft}px`)}><div /></div>}
    </div>}
  </details>;
});
