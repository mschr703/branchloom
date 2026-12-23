import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye, EyeOff, X } from 'lucide-react';
import type { TeamProjectMember } from '../../main/team-remote-client';
import type { ProviderScope } from '../../shared/team-providers';
import { useUiLanguage } from '../ui-language';
import { agentKindName, AgentProviderMark } from './AgentIdentity';
import { reportedTime } from './TeamPeopleActivity';
import { providersText } from './team-providers-language';
import './team-profile.css';
import './team-providers.css';

type Member = Pick<TeamProjectMember, 'displayName' | 'providers' | 'providersHidden'>;

/** The providers of one member, only as far as a device or a run proves them. `scope` belongs to the own row. */
export function TeamMemberProviders({ member, scope, onSaved }: { member: Member; scope?: ProviderScope; onSaved?: () => void }) {
  const language = useUiLanguage();
  const t = providersText(language);
  const [open, setOpen] = useState(false);
  const { providers, providersHidden } = member;
  // An older team server says nothing about providers. "Not known" would sound like a missing answer of the person.
  if (!providers) return null;
  return <div className="team-providers">
    {providers.length ? <ul>{providers.map(({ kind, setUpAt, usedAt }) => <li key={kind}
      title={[usedAt ? t('usedHint') : t('unusedHint'), !setUpAt && t('goneHint')].filter(Boolean).join(' ')}>
      <AgentProviderMark kind={kind} /><strong>{agentKindName(kind, language)}</strong>
      <span>{usedAt ? <>{t('used')} {reportedTime(usedAt, language)}</> : t('setUp')}</span>
    </li>)}</ul> : <span>{t(providersHidden ? 'hidden' : 'unknown')}</span>}
    {scope && <button type="button" className="text-button" aria-haspopup="dialog" title={t('changeVisibility')} aria-label={t('changeVisibility')}
      onClick={() => setOpen(true)}>{providersHidden ? <EyeOff size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}{t('visibility')}</button>}
    {scope && open && createPortal(<VisibilityDialog key={Object.values(scope).join('/')} scope={scope} shown={!providersHidden}
      onSaved={onSaved} close={() => setOpen(false)} />, document.body)}
  </div>;
}

function VisibilityDialog({ scope, shown, onSaved, close }: { scope: ProviderScope; shown: boolean; onSaved?: () => void; close: () => void }) {
  const t = providersText(useUiLanguage());
  const title = useId(), explanation = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [current, setCurrent] = useState(shown);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  // Another device of the same person can change it meanwhile.
  useEffect(() => setCurrent(shown), [shown]);
  async function toggle() {
    if (busy) return;
    setBusy(true); setFailed(false);
    try {
      setCurrent((await window.studio.setTeamProviderSharing({ ...scope, shown: !current })).shown);
      onSaved?.();
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="team-profile-dialog team-providers-dialog" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); close(); }}>
    <header><h2 id={title}>{t('title')}</h2>
      <button type="button" className="icon-button" aria-label={t('close')} onClick={close}><X size={18} /></button>
    </header>
    <button type="button" className="team-agent-start" role="switch" aria-checked={current} aria-describedby={explanation}
      aria-busy={busy} onClick={() => void toggle()}><span aria-hidden="true" />{busy ? t('saving') : t('show')}</button>
    <div id={explanation}><p>{t('explain')}</p><p>{t('scope')}</p></div>
    {failed && <p className="inline-error" role="alert">{t('failed')}</p>}
  </dialog>;
}
