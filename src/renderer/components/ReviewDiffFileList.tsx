import type { CardDiffFile } from '../../shared/diff-review';
import { DIFF_SORTS, type DiffFolder, type DiffPreferences, type DiffSort } from '../diff-view-model';
import { FileFacts } from './ReviewDiffFile';
import type { ReviewDiffCopy } from './review-diff-language';

export function ReviewDiffFileList({ files, tree, preferences, t, onChange, onOpen }: {
  files: CardDiffFile[];
  /** Set while the list is shown by folder. */
  tree: DiffFolder | null;
  preferences: DiffPreferences;
  t: ReviewDiffCopy;
  onChange: (change: Partial<DiffPreferences>) => void;
  onOpen: (path: string) => void;
}) {
  const link = (file: CardDiffFile, folder: boolean) => {
    const cut = file.path.lastIndexOf('/') + 1;
    return <li key={file.path}><button type="button" data-path={file.path} title={file.path} onClick={() => onOpen(file.path)}>
      <bdi>{!folder && cut ? <span>{file.path.slice(0, cut)}</span> : null}<strong>{file.path.slice(cut)}</strong></bdi><FileFacts file={file} t={t} />
    </button></li>;
  };
  const branch = (folder: DiffFolder) => <>
    {folder.folders.map(item => <li key={item.path}><details className="review-diff-folder" open><summary>{item.name}</summary><ul>{branch(item)}</ul></details></li>)}
    {folder.files.map(file => link(file, true))}
  </>;
  return <nav className="review-diff-list" aria-label={t('fileList')}>
    <div className="review-diff-list-tools">
      <label>{t('sort')}<select value={preferences.sort} onChange={event => onChange({ sort: event.target.value as DiffSort })}>
        {DIFF_SORTS.map(sort => <option key={sort} value={sort}>{t(sort)}</option>)}</select></label>
      <div className="review-diff-choice" role="group" aria-label={t('fileList')}>{(['flat', 'tree'] as const).map(list => <button type="button" key={list}
        aria-pressed={preferences.list === list} onClick={() => onChange({ list })}>{t(list)}</button>)}</div>
    </div>
    <ul>{tree ? branch(tree) : files.map(file => link(file, false))}</ul>
  </nav>;
}
