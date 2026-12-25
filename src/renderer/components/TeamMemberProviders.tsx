import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Eye, EyeOff, X } from 'lucide-react';
import type { TeamProjectMember } from '../../main/team-remote-client';
import type { MemberProvider, ProviderScope, ProviderUsage, UsageSharing } from '../../shared/team-providers';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { agentKindName, AgentProviderMark } from './AgentIdentity';
import { reportedTime } from './TeamPeopleActivity';
import { providersText } from './team-providers-language';
import './team-profile.css';
import './team-providers.css';

type Member = Pick<TeamProjectMember, 'displayName' | 'providers' | 'providersHidden'>;

function ProviderList({ providers }: { providers: MemberProvider[] }) {
  const language = useUiLanguage();
  const t = providersText(language);
  return <ul>{providers.map(({ kind, setUpAt, usedAt, usage }) => <li key={kind}
    title={[usedAt ? t('usedHint') : t('unusedHint'), !setUpAt && t('goneHint')].filter(Boolean).join(' ')}>
    <AgentProviderMark kind={kind} /><strong>{agentKindName(kind, language)}</strong>
    <span>{usedAt ? <>{t('used')} {reportedTime(usedAt, language)}</> : t('setUp')}{usage && ','}</span>
    {usage && <UsageRest usage={usage} />}
  </li>)}</ul>;
}

/** One line, however many agents there are. The rest opens on demand, so ten members still fit on one page. */
function ProviderFold({ providers }: { providers: MemberProvider[] }) {
  const language = useUiLanguage();
  const t = providersText(language);
  const names = providers.map(({ kind }) => agentKindName(kind, language));
  const last = providers.filter(({ usedAt }) => usedAt).sort((a, b) => b.usedAt!.localeCompare(a.usedAt!))[0];
  return <>
    <details className="team-providers-all">
      <summary title={names.join(', ')}><span aria-hidden="true">{providers.map(({ kind }) => <AgentProviderMark key={kind} kind={kind} />)}</span>
        <strong>{names.length === 1 ? names[0] : t('agents').replace('{n}', String(names.length))}</strong>
        <ChevronRight size={14} aria-hidden="true" /></summary>
      <ProviderList providers={providers} />
    </details>
    {last && <small className="team-providers-last" title={t('usedHint')}>{t('latest').replace('{name}', agentKindName(last.kind, language))}, <time dateTime={last.usedAt!}>
      {new Date(last.usedAt!).toLocaleDateString(languageLocale(language), { dateStyle: 'short' })}</time></small>}
  </>;
}

/** The providers of one member, only as far as a device or a run proves them. `scope` belongs to the own row. */
export function TeamMemberProviders({ member, scope, onSaved }: { member: Member; scope?: ProviderScope; onSaved?: () => void }) {
  const language = useUiLanguage();
  const t = providersText(language);
  const [open, setOpen] = useState(false);
  const { providers, providersHidden } = member;
  // An older team server says nothing about providers. "Not known" would sound like a missing answer of the person.
  if (!providers) return null;
  return <div className="team-providers">
    {!providers.length ? <span>{t(providersHidden ? 'hidden' : 'unknown')}</span>
      : providers.length > 1 || providers[0]!.usage ? <ProviderFold providers={providers} /> : <ProviderList providers={providers} />}
    {scope && <button type="button" className="text-button" aria-haspopup="dialog" title={t('changeVisibility')} aria-label={t('changeVisibility')}
      onClick={() => setOpen(true)}>{providersHidden ? <EyeOff size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}<span>{t('visibility')}</span></button>}
    {scope && open && createPortal(<VisibilityDialog key={Object.values(scope).join('/')} scope={scope} shown={!providersHidden}
      onSaved={onSaved} close={() => setOpen(false)} />, document.body)}
  </div>;
}

/** What was left at the last measurement. The time belongs to it, because nobody knows what was used since. */
function UsageRest({ usage }: { usage: ProviderUsage }) {
  const language = useUiLanguage();
  const t = providersText(language);
  const locale = languageLocale(language);
  const number = (value: number, format: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, format).format(value);
  const windows = usage.windows.map(({ leftPercent, minutes, resetsAt }) => ({
    left: number(leftPercent / 100, { style: 'percent' }), resetsAt,
    length: minutes === null ? null : minutes % 1440 ? number(Math.round(minutes / 6) / 10, { style: 'unit', unit: 'hour' })
      : number(minutes / 1440, { style: 'unit', unit: 'day', unitDisplay: 'long' }),
  }));
  const rest = windows.map(({ left, length }) => length ? `${left} (${length})` : left).join(', ');
  const resets = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' });
  return <span className="team-provider-usage"
    title={windows.map(({ length, resetsAt }) => `${length ? `${length}: ` : ''}${t('reset')} ${resets.format(new Date(resetsAt))}`).join('\n')}>
    {t('left').replace('{rest}', rest)}, {t('measured')} {reportedTime(usage.measuredAt, language)}</span>;
}

function VisibilityDialog({ scope, shown, onSaved, close }: { scope: ProviderScope; shown: boolean; onSaved?: () => void; close: () => void }) {
  const t = providersText(useUiLanguage());
  const title = useId(), explanation = useId(), usageExplanation = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [current, setCurrent] = useState(shown);
  const [sharing, setSharing] = useState<UsageSharing | null>(null);
  const [busy, setBusy] = useState<'providers' | 'usage' | null>(null);
  const [failed, setFailed] = useState<'failed' | 'usageOffline' | null>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  // Another device of the same person can change it meanwhile.
  useEffect(() => setCurrent(shown), [shown]);
  const readUsage = () => window.studio.teamUsageSharing(scope).then(setSharing, () => setSharing(null));
  useEffect(() => { void readUsage(); }, []);
  async function toggle() {
    if (busy) return;
    setBusy('providers'); setFailed(null);
    try {
      setCurrent((await window.studio.setTeamProviderSharing({ ...scope, shown: !current })).shown);
      onSaved?.();
    } catch { setFailed('failed'); }
    // Hiding the providers ends the shared rest too.
    finally { await readUsage(); setBusy(null); }
  }
  async function toggleUsage() {
    if (busy || !sharing) return;
    const on = !sharing.on;
    setBusy('usage'); setFailed(null);
    try {
      setSharing(await window.studio.setTeamUsageSharing({ ...scope, on }));
      onSaved?.();
    } catch {
      setSharing({ ...sharing, on: false });
      setFailed(on ? 'failed' : 'usageOffline');
    } finally { setBusy(null); }
  }
  return <dialog ref={dialog} className="team-profile-dialog team-providers-dialog" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); close(); }}>
    <header><h2 id={title}>{t('title')}</h2>
      <button type="button" className="icon-button" aria-label={t('close')} onClick={close}><X size={18} /></button>
    </header>
    <button type="button" className="team-agent-start" role="switch" aria-checked={current} aria-describedby={explanation}
      aria-busy={busy === 'providers'} onClick={() => void toggle()}><span aria-hidden="true" />{busy === 'providers' ? t('saving') : t('show')}</button>
    <div id={explanation}><p>{t('explain')}</p><p>{t('scope')}</p></div>
    {sharing && <>
      <button type="button" className="team-agent-start" role="switch" aria-checked={current && sharing.on} aria-describedby={usageExplanation}
        disabled={!current} aria-busy={busy === 'usage'} onClick={() => void toggleUsage()}><span aria-hidden="true" />{busy === 'usage' ? t('saving') : t('showUsage')}</button>
      <div id={usageExplanation}><p>{t('usageExplain')}</p>
        <p>{sharing.now ? <>{t(current && sharing.on ? 'usageNow' : 'usagePreview')} <UsageRest usage={sharing.now} /></> : t('usageMissing')}</p></div>
    </>}
    {failed && <p className="inline-error" role="alert">{t(failed)}</p>}
  </dialog>;
}
