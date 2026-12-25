import { useEffect, useRef, useState } from 'react';
import { FileTerminal } from 'lucide-react';
import type { CardScriptsView, ScriptKind, ScriptReview, WaitingCard } from '../../shared/card-scripts';
import { languageLocale, type LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { cardScriptsText } from './card-scripts-language';
import { messageOf } from './git-defaults-language';
import { SettingGroup, SettingRow } from './SettingRows';

interface Draft { kind: ScriptKind; text: string; card?: WaitingCard; review?: ScriptReview }

/** Nothing here starts a script. An approval covers exactly the text and the files that were shown. */
export function ProjectCardScripts({ projectId, language = 'de' }: { projectId: string; language?: LanguagePreference }) {
  const t = cardScriptsText(language);
  const [view, setView] = useState<CardScriptsView | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const open = useRef(true);

  useEffect(() => {
    open.current = true;
    void window.studio.cardScripts?.(projectId).then(next => { if (open.current) setView(next); }, reason => { if (open.current) setError(messageOf(reason)); });
    return () => { open.current = false; };
  }, [projectId]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError('');
    try { await action(); }
    catch (reason) { if (open.current) setError(messageOf(reason)); }
    finally { if (open.current) setBusy(false); }
  }
  if (!view) return error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null;
  const target = ({ kind, text, card }: Draft) => ({ projectId, repositoryId: view.repositoryId, kind, text, ...(card ? { cardId: card.cardId } : {}) });
  const check = (next: Draft) => run(async () => {
    const review = await window.studio.reviewCardScript(target(next));
    if (open.current) setDraft({ ...next, review });
  });
  const approve = (next: Draft) => run(async () => {
    // Whatever was shown is over after this, also if the version has changed in the meantime.
    if (open.current) setDraft({ ...next, review: undefined });
    const saved = await window.studio.approveCardScript({ ...target(next), token: next.review!.token, confirmed: true });
    if (open.current) { setView(saved); setDraft(null); }
  });
  const remove = (kind: ScriptKind) => run(async () => {
    const saved = await window.studio.removeCardScript({ projectId, repositoryId: view.repositoryId, kind });
    if (open.current) setView(saved);
  });
  const edit = (kind: ScriptKind) => { setError(''); setDraft({ kind, text: view[kind]?.text ?? '' }); };
  const day = (value: string) => new Date(value).toLocaleDateString(languageLocale(language), { dateStyle: 'long' });

  const question = (item: Draft, review: ScriptReview) => <div className="project-card-folders-question" role="group" aria-label={t('review')}>
    <p><b>{item.card ? t('reviewCard', item.card.title) : t('review')}</b></p>
    <ol className="project-card-scripts-steps">{review.steps.map((step, index) => <li key={index}><code>{step}</code></li>)}</ol>
    <p>{t(review.files.length ? 'files' : 'noFiles')}</p>
    {review.files.map(file => <details key={file.path}><summary>{file.part === 'scripts' ? t('scripts', file.path) : file.path}</summary><pre tabIndex={0}>{file.content}</pre></details>)}
    <div><button type="button" className="secondary-button" disabled={busy} onClick={() => void approve(item)}>{t('approve')}</button>
      <button type="button" className="secondary-button" autoFocus disabled={busy} onClick={() => setDraft(item.card ? null : { ...item, review: undefined })}>{t(item.card ? 'cancel' : 'change')}</button></div>
  </div>;

  const part = (kind: ScriptKind) => {
    const script = view[kind], own = draft?.kind === kind ? draft : null, id = `card-script-${kind}-${projectId}`;
    return <div key={kind} className="project-card-scripts-part" data-script={kind}>
      <SettingRow label={t(kind)} hint={t(`${kind}Hint`)}>
        {own ? null : <span className="setting-actions"><button type="button" className="secondary-button small" aria-label={`${t(kind)}: ${t(script ? 'change' : 'add')}`} disabled={busy} onClick={() => edit(kind)}>{t(script ? 'change' : 'add')}</button>
          {script ? <button type="button" className="text-button" aria-label={`${t(kind)}: ${t('remove')}`} disabled={busy} onClick={() => void remove(kind)}>{t('remove')}</button> : null}</span>}</SettingRow>
      {script && (!own || own.card) ? <><pre tabIndex={0}>{script.text}</pre><p>{t('approved', day(script.approvedAt))}. {t(`${kind}Note`)}</p></> : null}
      {own?.review ? question(own, own.review) : own && !own.card ? <div className="project-card-scripts-edit">
        <label htmlFor={id}>{t('field', t(kind))}</label>
        <textarea id={id} rows={4} spellCheck={false} autoFocus value={own.text} aria-describedby={`${id}-field`} disabled={busy} onChange={event => setDraft({ kind, text: event.target.value })} />
        <p id={`${id}-field`}>{t('fieldHint')}</p>
        <div><button type="button" className="secondary-button" disabled={busy || !own.text.trim()} onClick={() => void check(own)}>{t('check')}</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setDraft(null)}>{t('cancel')}</button></div>
      </div> : null}
      {view.waiting.filter(item => item.kind === kind && own?.card?.cardId !== item.cardId).map(item => <div key={item.cardId} className="project-card-scripts-waiting"><p>{t('waiting', item.title, item.files.join(', '))}</p>
        <button type="button" className="secondary-button" disabled={busy} aria-label={`${t('check')}: ${item.title}`} onClick={() => void check({ kind, text: script!.text, card: item })}>{t('check')}</button></div>)}
    </div>;
  };
  return <SettingGroup icon={FileTerminal} title={t('title')} hint={t('hint')} className="project-card-scripts">
    {error ? <p role="alert">{shownFailure(language, error)}</p> : null}
    {part('prepare')}{part('stop')}
  </SettingGroup>;
}
