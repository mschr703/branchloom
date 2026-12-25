import { useEffect, useState } from 'react';
import { Share2 } from 'lucide-react';
import type { TeamBoardComment, TeamBoardInvite } from '../../shared/team-board';
import { languageLocale, type LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { projectSettingsCopy } from './project-settings-language';
import { SettingIcon } from './SettingRows';
import './team-board-share.css';

type Transport = 'local' | 'tailnet';
type FreshLink = { invite: TeamBoardInvite; secret: string; url: string; transport: Transport };
const errorText = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

export function TeamBoardShare({ projectId, language = 'de' }: { projectId: string; language?: LanguagePreference }) {
  const t = projectSettingsCopy[language];
  const [name, setName] = useState('');
  const [invites, setInvites] = useState<TeamBoardInvite[]>([]);
  const [comments, setComments] = useState<TeamBoardComment[]>([]);
  const [canComment, setCanComment] = useState(false);
  const [fresh, setFresh] = useState<FreshLink | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<'' | 'createdComments' | 'createdRead' | 'copied' | 'opened' | 'revoked'>('');

  useEffect(() => {
    let active = true;
    setFresh(null); setError(''); setNotice(''); setInvites([]); setComments([]); setCanComment(false);
    void Promise.all([window.studio.teamBoardInvites(projectId), window.studio.teamBoardComments(projectId)])
      .then(([nextInvites, nextComments]) => { if (active) { setInvites(nextInvites); setComments(nextComments); } })
      .catch((reason: unknown) => { if (active) setError(errorText(reason)); });
    const timer = setInterval(() => { if (!document.hidden) void window.studio.teamBoardComments(projectId)
      .then((value) => { if (active) setComments(value); }).catch(() => undefined); }, 10_000);
    return () => { active = false; clearInterval(timer); };
  }, [projectId]);

  async function create(transport: Transport) {
    if (!name.trim() || pending) return;
    setPending(true); setError(''); setNotice('');
    try {
      const created = await window.studio.createTeamBoardInvite({ projectId, displayName: name.trim(), transport, canComment });
      setFresh({ ...created, transport });
      setInvites(await window.studio.teamBoardInvites(projectId));
      setName('');
      setNotice(canComment ? 'createdComments' : 'createdRead');
    } catch (reason) { setError(errorText(reason)); }
    finally { setPending(false); }
  }

  async function useLink(action: 'copy' | 'open') {
    if (!fresh) return;
    setError(''); setNotice('');
    try {
      const input = { secret: fresh.secret, transport: fresh.transport };
      if (action === 'copy') await window.studio.copyTeamBoardInvite(input);
      else await window.studio.openTeamBoardInvite(input);
      setNotice(action === 'copy' ? 'copied' : 'opened');
    } catch (reason) { setError(errorText(reason)); }
  }

  async function revoke(inviteId: string) {
    if (pending) return;
    setPending(true); setError(''); setNotice('');
    try {
      const updated = await window.studio.revokeTeamBoardInvite({ projectId, inviteId });
      setInvites((current) => current.map((item) => item.id === inviteId ? updated : item));
      if (fresh?.invite.id === inviteId) setFresh(null);
      setNotice('revoked');
    } catch (reason) { setError(errorText(reason)); }
    finally { setPending(false); }
  }

  return <section className="team-board-share" aria-label={t.shareBoard}>
    <SettingIcon icon={Share2} />
    <div className="team-board-share-heading"><div><h3>{t.shareBoard}</h3>
      <p>{t.guestHint}</p></div><span>{t.guestAccess}</span></div>
    <div className="team-board-share-create"><label htmlFor={`team-board-guest-${projectId}`}>{t.guestName}</label>
      <div className="team-board-share-controls"><input id={`team-board-guest-${projectId}`} value={name} maxLength={80} autoComplete="off" placeholder={t.guestExample} disabled={pending} onChange={(event) => setName(event.currentTarget.value)} />
        <button type="button" className="secondary-button" disabled={pending || !name.trim()} onClick={() => void create('tailnet')}>{t.tailnet}</button>
        <button type="button" className="text-button" disabled={pending || !name.trim()} onClick={() => void create('local')}>{t.testHere}</button></div>
      <label className="team-board-share-permission"><input type="checkbox" checked={canComment} disabled={pending} onChange={(event) => setCanComment(event.currentTarget.checked)} /> {t.allowComments}</label>
      <p className="team-board-share-hint">{t.commentsHint}</p></div>
    {fresh && !fresh.invite.revokedAt ? <div className="team-board-share-link" role="status"><label htmlFor={`team-board-link-${projectId}`}>{(fresh.invite.canComment ? t.commentLink : t.readLink).replace('{name}', () => fresh.invite.displayName)}</label>
      <input id={`team-board-link-${projectId}`} readOnly value={fresh.url} onFocus={(event) => event.currentTarget.select()} />
      <div><button type="button" className="secondary-button" onClick={() => void useLink('copy')}>{t.copyLink}</button>
        <button type="button" className="text-button" onClick={() => void useLink('open')}>{t.openLink}</button></div></div> : null}
    {invites.length ? <div className="team-board-share-invites"><h4>{t.invites}</h4>
      <ul>{invites.map((invite) => { const active = !invite.revokedAt && Date.parse(invite.expiresAt) > Date.now();
        return <li key={invite.id}><div><strong>{invite.displayName}</strong><small>{active ? (invite.canComment ? t.commentUntil : t.readUntil)
          .replace('{date}', new Date(invite.expiresAt).toLocaleString(languageLocale(language))) : t.ended}</small></div>
          {active ? <button type="button" className="text-button" disabled={pending} onClick={() => void revoke(invite.id)}>{t.revoke}</button> : null}</li>;
      })}</ul></div> : null}
    <div className="team-board-share-comments"><h4>{t.feedback}</h4>
      {comments.length ? <ul>{comments.map((comment) => <li key={comment.id}><div><strong>{comment.cardTitle}</strong><small>{comment.displayName} · {new Date(comment.createdAt).toLocaleString(languageLocale(language))}</small></div><p>{comment.body}</p></li>)}</ul>
        : <p>{t.noComments}</p>}</div>
    <p className="team-board-share-footnote">{t.guestScope}</p>
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null}
    {notice ? <p className="inline-note" role="status">{t[notice]}
      {notice === 'createdComments' || notice === 'createdRead' ? ' ' + t.linkExpiry : ''}</p> : null}
  </section>;
}
