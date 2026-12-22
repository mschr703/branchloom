import { useState } from 'react';
import { GitMerge, RefreshCw } from 'lucide-react';
import type { IdeaMatchCandidate, IdeaMatchKind, IdeaMatchPreview } from '../../shared/idea-matches';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { ideaMatchOrigin, ideaMatchReason, ideaMatchText } from './idea-match-language';
import { ideaToolProblem } from './idea-tools-problem';
import './idea-matches.css';

const keyOf = (item: Pick<IdeaMatchCandidate, 'kind' | 'id'>) => `${item.kind}:${item.id}`;

export function IdeaMatchPanel({ projectId, ideaId, dirty, onOpenIdea, onOpenCard, onLinksChanged }: {
  projectId: string; ideaId: string; dirty: boolean; onOpenIdea: (id: string) => void; onOpenCard: (id: string) => void; onLinksChanged: () => Promise<void>;
}) {
  const language = useUiLanguage();
  const t = ideaMatchText(language);
  const [preview, setPreview] = useState<IdeaMatchPreview | null>(null);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const candidate = preview?.candidates.find((item) => keyOf(item) === selected);

  async function refresh() {
    if (!ideaId || dirty || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await window.studio.previewIdeaMatches({ projectId, ideaId });
      setPreview(next);
      setSelected((old) => next.candidates.some((item) => keyOf(item) === old) ? old : keyOf(next.candidates[0] ?? { kind: 'idea', id: '' }));
    } catch (reason) { setError(ideaToolProblem(reason, language)); }
    finally { setBusy(false); }
  }

  async function link() {
    if (!candidate || busy || dirty) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await window.studio.linkIdeaMatch({ projectId, ideaId, kind: candidate.kind, sourceId: candidate.id, expectedSignature: candidate.signature });
      setPreview(next); setSelected(''); await onLinksChanged(); setNotice(t('linkedNow'));
    } catch (reason) { setError(ideaToolProblem(reason, language)); }
    finally { setBusy(false); }
  }

  async function unlink(kind: IdeaMatchKind, sourceId: string) {
    if (busy || dirty) return;
    setBusy(true); setError(''); setNotice('');
    try {
      setPreview(await window.studio.unlinkIdeaMatch({ projectId, ideaId, kind, sourceId }));
      await onLinksChanged();
      setNotice(t('released'));
    } catch (reason) { setError(ideaToolProblem(reason, language)); }
    finally { setBusy(false); }
  }

  return <section className="idea-match-panel" aria-label={t('region')}>
    <div className="ideas-panel-heading"><div><span className="ideas-kicker">{t('kicker')}</span><h3>{t('title')}</h3></div><button type="button" className="secondary-button" disabled={!ideaId || dirty || busy} onClick={() => void refresh()}><RefreshCw size={15} aria-hidden="true" /> {t(preview ? 'again' : 'check')}</button></div>
    <p className="ideas-disclosure">{t('how')}</p>
    {!ideaId ? <p className="ideas-muted">{t('saveIdea')}</p> : dirty ? <p className="ideas-muted">{t('saveChanges')}</p> : null}
    {preview ? <>
      {preview.limited ? <p className="inline-note">{t('limited')}</p> : null}
      {preview.links.length ? <div className="idea-match-links"><strong>{t('linked')}</strong><ul>{preview.links.map((link) => <li key={`${link.kind}:${link.id}`}><span><b>{link.title ?? t('gone')}</b><small>{ideaMatchOrigin(language, link)} · {new Date(link.linkedAt).toLocaleString(languageLocale(language))}</small></span><div>{link.available ? <button className="text-button" type="button" onClick={() => link.kind === 'idea' ? onOpenIdea(link.id) : onOpenCard(link.id)}>{t('open')}</button> : null}<button className="text-button" type="button" disabled={busy || dirty} onClick={() => void unlink(link.kind, link.id)}>{t('release')}</button></div></li>)}</ul></div> : null}
      {preview.candidates.length ? <div className="idea-match-layout"><div className="idea-match-results" aria-label={t('possible')}>{preview.candidates.map((item) => <button type="button" key={keyOf(item)} className={selected === keyOf(item) ? 'idea-match-result selected' : 'idea-match-result'} aria-current={selected === keyOf(item) ? 'true' : undefined} onClick={() => setSelected(keyOf(item))}><span>{ideaMatchOrigin(language, item)}{item.archived ? ` · ${t('archived')}` : ''}</span><strong>{item.title}</strong><small>{ideaMatchReason(language, item.sharedWords)}</small></button>)}</div>
        {candidate ? <div className="idea-match-review"><div className="idea-match-pair"><article><small>{t('current')}</small><strong>{preview.idea.title}</strong><p>{preview.idea.body || t('noNotes')}</p></article><article><small>{ideaMatchOrigin(language, candidate)}{candidate.archived ? ` · ${t('archived')}` : ''}</small><strong>{candidate.title}</strong><p>{candidate.body || t('noNotes')}</p></article></div><div className="idea-match-actions"><p>{t('effect')}</p><button type="button" className="secondary-button" disabled={busy || dirty} onClick={() => void link()}><GitMerge size={15} aria-hidden="true" /> {t('link')}</button></div></div> : null}</div> : !preview.idea.mergedIntoIdeaId ? <p className="ideas-muted">{t('none')}</p> : null}
      {preview.idea.mergedIntoIdeaId ? <p className="ideas-muted">{t('merged')}</p> : null}
    </> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {notice ? <p className="inline-note" role="status">{notice}</p> : null}
  </section>;
}
