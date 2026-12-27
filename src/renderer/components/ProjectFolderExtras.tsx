import { useEffect, useRef, useState } from 'react';
import { FilePlus2 } from 'lucide-react';
import type { ExtraPreview, FolderExtras, FolderExtrasView } from '../../shared/worktree-extras';
import { fileSize } from '../file-size';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { folderExtrasText } from './folder-extras-language';
import { messageOf } from './git-defaults-language';
import { SettingGroup, SettingRow, SettingSaved } from './SettingRows';

export function ProjectFolderExtras({ projectId, language = 'de' }: { projectId: string; language?: LanguagePreference }) {
  const t = folderExtrasText(language);
  const [view, setView] = useState<FolderExtrasView | null>(null);
  const [path, setPath] = useState('');
  const [selection, setSelection] = useState<string | null>(null);
  const [preview, setPreview] = useState<ExtraPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const open = useRef(true), wanted = useRef('');

  useEffect(() => {
    open.current = true;
    void window.studio.folderExtras?.(projectId).then(next => { if (open.current) setView(next); }, reason => { if (open.current) setError(messageOf(reason)); });
    return () => { open.current = false; };
  }, [projectId]);

  async function choose(next: string) {
    wanted.current = next;
    setPath(next); setPreview(null); setError(''); setSaved(false);
    if (!next) return;
    try {
      const found = await window.studio.previewFolderExtra({ projectId, path: next });
      if (open.current && wanted.current === next) setPreview(found);
    } catch (reason) { if (open.current && wanted.current === next) setError(messageOf(reason)); }
  }

  async function save(extras: FolderExtras, selected?: string[]) {
    if (busy || !view) return;
    setBusy(true); setError(''); setSaved(false);
    try {
      const next = await window.studio.saveFolderExtras({ projectId, repositoryId: view.repositoryId, extras, ...(selected && { selected }) });
      if (!open.current) return;
      if (selected) setSelection(null);
      wanted.current = '';
      setView(next); setPath(''); setPreview(null); setSaved(true);
    } catch (reason) {
      if (!open.current) return;
      setError(messageOf(reason));
      const current = await window.studio.folderExtras(projectId).catch(() => null);
      if (open.current && current) setView(current);
    } finally { if (open.current) setBusy(false); }
  }

  if (!view) return error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null;
  const extras = (skip?: string): FolderExtras => {
    const list = (kind: 'copy' | 'link') => view.chosen.filter(item => item.kind === kind && item.path !== skip).map(item => item.path);
    return { copies: list('copy'), links: list('link') };
  };
  const amount = (item: ExtraPreview) => item.more ? t('many') : t(item.fileCount === 1 ? 'one' : 'count', String(item.fileCount), fileSize(language, item.bytes));
  const details = (item: ExtraPreview) => <>
    {item.sensitive.length ? <p className="project-folder-extras-warning">{t('sensitive', item.sensitive.length > 3 ? t('andMore', item.sensitive.slice(0, 3).join(', '), String(item.sensitive.length - 3)) : item.sensitive.join(', '))}</p> : null}
    {item.folder && !item.more && item.files.length ? <details><summary>{t('show')}</summary><ul>{item.files.map(file => <li key={file}><bdi>{file}</bdi></li>)}</ul></details> : null}
  </>;
  // The same risk applies to every link, so it stands here once.
  const linked = view.chosen.some(item => item.kind === 'link');
  const { checkout } = view;
  const savedPaths = checkout?.selected.join('\n') ?? '';
  const size = (bytes: number) => fileSize(language, bytes);
  const free = view.candidates.filter(item => !view.chosen.some(({ path: taken }) => item.path === taken || item.path.startsWith(`${taken}/`)));
  const options = (folder: boolean) => free.filter(item => item.folder === folder).map(item => <option key={item.path} value={item.path}>{item.path}</option>);

  return <>
  {checkout && <SettingGroup title={t('checkout')} className="project-folder-extras" hint={t('explain')}>
    <SettingRow label={<label htmlFor={`checkout-paths-${projectId}`}>{t('paths')}</label>} hint={linked ? t('noLinks') : undefined}>
      <textarea id={`checkout-paths-${projectId}`} rows={3} value={selection ?? savedPaths} disabled={busy || linked}
        spellCheck={false} onChange={event => { setSelection(event.target.value); setSaved(false); setError(''); }} />
    </SettingRow>
    <SettingRow label={checkout.needed ? t('estimate', size(checkout.bytes), size(checkout.fullBytes)) : t('unknown')}
      hint={checkout.needed ? t('space', size(checkout.needed), size(checkout.freeBytes), size(checkout.freeMemory)) : undefined}>
      <button type="button" className="secondary-button" disabled={busy || linked || selection === null || selection === savedPaths}
        onClick={() => void save(extras(), (selection ?? '').split('\n').map(line => line.trim()).filter(Boolean))}>{t('apply')}</button>
    </SettingRow>
    {checkout.copies.length > 0 && <details><summary>{t('receipt')}</summary><ul>{checkout.copies.map(copy =>
      <li key={copy.cardId}><bdi>{copy.title}</bdi> · {size(copy.bytes)}</li>)}</ul></details>}
  </SettingGroup>}
  <SettingGroup icon={FilePlus2} title={t('title')} hint={t('hint')} className="project-folder-extras" action={<SettingSaved>{saved ? t('saved') : ''}</SettingSaved>}>
    {error ? <p role="alert">{shownFailure(language, error)}</p> : null}
    {view.chosen.length ? <ul className="project-folder-extras-list">{view.chosen.map(item => <li key={item.path} data-extra={item.path}>
      <div><strong><bdi>{item.path}</bdi></strong><p>{t(item.kind === 'copy' ? 'copied' : 'linked')}{item.problem === 'missing' ? '' : ` · ${amount(item)}`}</p>
        {item.problem ? <p className="project-folder-extras-warning">{t(item.problem)} {t(item.problem === 'missing' ? 'without' : 'stops')}</p> : <><p>{t(item.kind === 'copy' ? 'copyMeans' : 'linkMeans')}</p>{details(item)}</>}</div>
      <button type="button" className="secondary-button" aria-label={t('removeOne', item.path)} disabled={busy} onClick={() => void save(extras(item.path))}>{t('remove')}</button>
    </li>)}</ul> : null}
    {linked ? <p className="project-folder-extras-warning">{t('linkWindows')}</p> : null}
    {free.length ? <SettingRow label={<label htmlFor={`folder-extras-add-${projectId}`}>{t('choose')}</label>} hint={view.moreCandidates ? t('more') : undefined}>
      <select id={`folder-extras-add-${projectId}`} value={path} disabled={busy} onChange={event => void choose(event.target.value)}>
        <option value="">{t('empty')}</option>
        {free.some(item => item.folder) ? <optgroup label={t('folders')}>{options(true)}</optgroup> : null}
        {free.some(item => !item.folder) ? <optgroup label={t('files')}>{options(false)}</optgroup> : null}
      </select></SettingRow> : view.chosen.length ? null : <p>{t('nothing')}</p>}
    {path && !preview && !error ? <p role="status">{t('reading')}</p> : null}
    {preview ? <div className="project-folder-extras-preview">
      <p>{amount(preview)}</p>
      {details(preview)}
      <dl>
        <div><dt><button type="button" className="secondary-button" disabled={busy || preview.copyProblem !== null} aria-describedby={`folder-extras-copy-${projectId}`} onClick={() => { const next = extras(); void save({ ...next, copies: [...next.copies, preview.path] }); }}>{t('copy')}</button></dt>
          <dd id={`folder-extras-copy-${projectId}`}>{t(preview.copyProblem ?? 'copyMeans')}</dd></div>
        <div><dt><button type="button" className="secondary-button" disabled={busy || !!savedPaths || preview.linkProblem !== null} aria-describedby={`folder-extras-link-${projectId}`} onClick={() => { const next = extras(); void save({ ...next, links: [...next.links, preview.path] }); }}>{t('link')}</button></dt>
          <dd id={`folder-extras-link-${projectId}`}>{t(savedPaths ? 'noLinks' : preview.linkProblem ?? 'linkMeans')}{savedPaths || preview.linkProblem || linked ? '' : ` ${t('linkWindows')}`}</dd></div>
      </dl>
    </div> : null}
  </SettingGroup></>;
}
