import { BookOpen, Box, ChartColumn, ChevronDown, Puzzle, UserRoundCheck } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { RoleScope } from '../../shared/custom-roles';
import type { ExtensionChange, ExtensionState } from '../../shared/extensions';
import { skillKey, type ProjectSkill } from '../../shared/skill-library';
import { sameTeamExtension, teamExtensionKey, type PluginDuty, type TeamExtensionEntry, type TeamExtensionItem } from '../../shared/team-extensions';
import { languageLocale, type LanguagePreference } from '../language';
import { adoptRole, adoptSkill, extensionStatus, newerVersion, ownRole, sharedPlugin, sharedRole, sharedSkill, type DeviceLibrary,
  type ExtensionFailure, type ExtensionStatus, type LibraryTarget, type SharedExtensions } from '../team-extensions';
import type { SkillShelf } from '../use-skill-shelf';
import { extensionCopy } from './extension-copy';
import { roleCopy } from './role-copy';
import { UsedSkills } from './SkillCells';
import type { SkillReviewRequest } from './SkillReview';
import { skillIcons } from './skill-icons';

/** One step at a time. The catalog shows the reason when a step fails and reads this device again afterwards. */
export type ExtensionTask = (task: () => Promise<ExtensionFailure | null | void>) => Promise<boolean>;
type Shared = { language: LanguagePreference; shared: SharedExtensions; busy: boolean; run: ExtensionTask };

export const extensionId = (item: TeamExtensionItem) => item.kind + ':' + teamExtensionKey(item);

export function sharedEntry(shared: SharedExtensions | undefined, item: TeamExtensionItem): TeamExtensionEntry | undefined {
  return shared?.list?.entries.find(entry => extensionId(entry.item) === extensionId(item));
}

export function ExtensionIcon({ item }: { item: TeamExtensionItem }) {
  const Icon = item.kind === 'agent-skill' ? BookOpen : item.kind === 'role' ? UserRoundCheck : item.kind === 'skill' ? skillIcons[item.role]
    : item.id === 'studio-models' ? Box : item.id === 'repository-report' ? ChartColumn : Puzzle;
  return <Icon size={22} aria-hidden />;
}

/** What a plugin may read on this device, taken from the version inside this app. */
export function PluginAccess({ entry, language }: { entry: ExtensionState; language: LanguagePreference }) {
  const t = extensionCopy(language);
  return <>
    <dl><div><dt>{t('source')}</dt><dd>{t('catalogSource')} · {entry.publisher} · {t('version')} {entry.version}</dd></div></dl>
    <strong>{t('access')}</strong>
    <ul>{entry.permissions.map(permission => <li key={permission}>
      {t(({ 'studio:discover': 'discovery', 'studio:read-selection': 'selection', 'git:read-tree': 'git' } as const)[permission])}
    </li>)}</ul>
  </>;
}

/** The open details already show everything that would be shared. */
export function ShareExtension({ item, language, shared, busy, run }: Shared & { item: TeamExtensionItem }) {
  const t = extensionCopy(language);
  const entry = sharedEntry(shared, item);
  // Whether a plugin of the list is required is decided there.
  if (shared.readOnly || !shared.list?.canAdd || entry && (item.kind === 'plugin' || !entry.canEdit || sameTeamExtension(entry.item, item))) return null;
  return <div className="extension-share">
    <p>{t(item.kind === 'plugin' ? 'requireInfo' : item.kind === 'role' ? 'addRole' : 'addInfo')}</p>
    <button type="button" className={entry ? 'secondary-button' : 'primary-button'} disabled={busy}
      onClick={() => void run(() => shared.change({ action: 'put', item, expected: entry?.stamp ?? null }))}>{t(entry ? 'update' : 'add')}</button>
  </div>;
}

const order = ['agent-skill', 'plugin', 'role', 'skill'] as const;

export function ProjectExtensions({ language, shared, busy, run, plugins, library, shelf, project, matches, onPlugin, onManage, onReview, onBrowse }: Shared & {
  plugins: ExtensionState[]; library: DeviceLibrary; shelf: SkillShelf; project?: RoleScope;
  matches: (item: TeamExtensionItem, text: string[]) => boolean;
  onPlugin: (entry: ExtensionState, action: ExtensionChange['action']) => Promise<void>;
  onManage?: (target: LibraryTarget) => void; onReview: (review: SkillReviewRequest) => void;
  onBrowse: () => void;
}) {
  const t = extensionCopy(language), role = roleCopy(language);
  const [open, setOpen] = useState<string>();
  const root = useRef<HTMLDivElement>(null), done = useRef<string | undefined>(undefined);
  const { list, reload } = shared;
  // The pressed button is gone afterwards. Keep the keyboard at the entry it belonged to.
  useEffect(() => {
    if (busy || !done.current) return;
    const rows = [...root.current?.querySelectorAll<HTMLElement>('[data-extension]') ?? []];
    (rows.find(row => row.dataset.extension === done.current) ?? rows[0])?.querySelector<HTMLElement>('.extension-title')?.focus();
    done.current = undefined;
  }, [busy]);
  useEffect(() => {
    reload();
    // Others may add something while this is open.
    const timer = setInterval(() => { if (!document.hidden) reload(); }, 10_000);
    return () => clearInterval(timer);
  }, [reload]);
  const step: ExtensionTask = task => run(async () => {
    const reason = await task();
    done.current = open;
    if (!reason) setOpen(undefined);
    return reason;
  });
  const plug = async (entry: ExtensionState, action: ExtensionChange['action']) => {
    done.current = extensionId(sharedPlugin(entry));
    await onPlugin(entry, action);
    setOpen(undefined);
  };
  if (shared.state === 'unsupported') return <p className="extension-note" role="status">{t('projectUnsupported')}</p>;
  if (!list) return shared.state === 'loading' ? <div className="extension-note" aria-busy="true" />
    : <p className="extension-note" role="alert">{t(shared.state === 'denied' ? 'denied' : 'projectFailed')}{' '}
      <button type="button" className="text-button" disabled={busy} onClick={reload}>{t('reload')}</button></p>;
  const title = (item: TeamExtensionItem) => item.kind === 'agent-skill' ? item.title : item.kind === 'skill' ? role(item.role)
    : item.kind === 'role' ? item.name : plugins.find(entry => entry.id === item.id)?.name ?? item.name;
  const loadedSkill = (item: Extract<TeamExtensionItem, { kind: 'agent-skill' }>): ProjectSkill =>
    shared.skills.find(skill => skillKey(skill) === skillKey(item) && skill.digest === item.digest) ?? { ...item, description: '', state: 'missing' };
  const visible = (item: TeamExtensionItem) => matches(item, [title(item), ...(item.kind === 'role' ? [item.mission] : item.kind === 'skill' ? item.criteria
    : item.kind === 'agent-skill' ? [item.repository, loadedSkill(item).description] : [])]);
  const about = (item: TeamExtensionItem) => item.kind === 'role' ? item.mission : item.kind === 'skill' ? item.criteria[0]
    : item.kind === 'agent-skill' ? undefined : item.id === 'studio-models' ? t('studio') : item.id === 'repository-report' ? t('report') : undefined;
  const toggle = (item: TeamExtensionItem) => setOpen(open === extensionId(item) ? undefined : extensionId(item));
  const date = new Intl.DateTimeFormat(languageLocale(language), { day: 'numeric', month: 'short' });
  const entries = list.entries.filter(entry => visible(entry.item));
  const from = (entry: TeamExtensionEntry) => [entry.addedBy && t('addedBy').replace('{name}', entry.addedBy), date.format(entry.updatedAt)].filter(Boolean).join(' · ');
  const drop = (entry: TeamExtensionEntry) => entry.canEdit && !shared.readOnly && <Drop language={language} busy={busy} onDrop={() => step(() => shared.change({ action: 'remove', kind: entry.item.kind, key: teamExtensionKey(entry.item), expected: entry.stamp }))} />;
  const row = (entry: TeamExtensionEntry) => {
    const { item } = entry, key = extensionId(item), expanded = open === key;
    if (item.kind === 'agent-skill') return null;
    const status = extensionStatus(item, plugins, library);
    const plugin = item.kind === 'plugin' ? plugins.find(known => known.id === item.id) : undefined;
    const duty = item.kind === 'plugin' && item.required ? shared.duty?.plugins.find(known => known.id === item.id) : undefined;
    // The owner decides about it and is never held up by it.
    const must = !!duty && !shared.duty!.exempt && status !== 'active' && status !== 'outdated' && status !== 'blocked';
    const skipped = status === 'missing' && !duty && shared.skipped(entry);
    const set = !skipped && (status === 'missing' || status === 'differs' && (item.kind !== 'plugin' || !!plugin?.review));
    return <ExtensionRow key={key} id={key} item={item} title={title(item)} open={expanded} busy={busy} onToggle={() => toggle(item)}
      text={about(item)} meta={<>
        <small className="extension-state" data-state={skipped ? 'skipped' : status}>{t(must ? 'mustAllow' : skipped ? 'skipped' : status === 'blocked' ? 'withdrawn'
          : status === 'limited' ? item.kind === 'role' ? 'roleLimited' : 'skillLimited' : status)}</small>
        <small>{[item.kind === 'plugin' && t(item.required ? 'required' : 'voluntary'), from(entry)].filter(Boolean).join(' · ')}</small>
        {duty && list.canAdd && <small>{waitingText(duty, t)}</small>}</>}
      actions={<>
        {set && !expanded && <button type="button" className={must ? 'primary-button' : 'secondary-button'} disabled={busy} aria-label={title(item) + ' · ' + t(actionOf(item, status))}
          onClick={() => toggle(item)}>{t(actionOf(item, status))}</button>}
        {status === 'off' && plugin && <button type="button" className={must ? 'primary-button' : 'secondary-button'} disabled={busy}
          onClick={() => void plug(plugin, 'enable')}>{t('enable')}</button>}
        {status === 'missing' && !duty && <button type="button" className="text-button" disabled={busy}
          aria-label={title(item) + ' · ' + t(skipped ? actionOf(item, status) : 'skip')}
          onClick={() => { shared.skip(entry, !skipped); setOpen(skipped ? extensionId(item) : undefined); }}>{t(skipped ? actionOf(item, status) : 'skip')}</button>}
      </>}>
      {plugin ? <PluginAccess entry={plugin} language={language} /> : <Content item={item} language={language} />}
      {status === 'differs' && item.kind !== 'plugin' && <Yours item={item} library={library} language={language} shared={shared} busy={busy} run={step} />}
      {set && <Setup key={status} item={item} plugin={plugin} library={library} project={project} language={language} busy={busy} run={step}
        onPlugin={plug} onManage={onManage} />}
      {item.kind === 'plugin' && list.canAdd && entry.canEdit && !shared.readOnly && <Duty item={item} plugin={plugin} language={language} busy={busy}
        onChange={next => void step(() => shared.change({ action: 'put', item: next, expected: entry.stamp }))} />}
      {drop(entry)}
    </ExtensionRow>;
  };
  const kinds = order.map(kind => ({ kind, entries: entries.filter(entry => entry.item.kind === kind) })).filter(group => group.entries.length);
  return <div ref={root}>
    {shared.state === 'failed' && <p className="extension-note" role="alert">{t('projectFailed')}{' '}
      <button type="button" className="text-button" disabled={busy} onClick={reload}>{t('reload')}</button></p>}
    {!entries.length && <div className="extension-note"><p role="status">{t(list.entries.length ? 'empty' : 'projectEmpty')}</p>
      {!list.entries.length && (list.canAdd && !shared.readOnly ? <><p>{t('projectFirst')}</p>
        <button type="button" className="secondary-button" disabled={busy} onClick={onBrowse}>{t('browse')}</button></> : <p>{t('projectLeads')}</p>)}</div>}
    {kinds.map(group => <section key={group.kind} className="extension-kind" aria-label={t(kindTitle[group.kind])}>
      <h3 className="extension-group">{t(kindTitle[group.kind])}</h3>{group.kind === 'agent-skill'
        ? <UsedSkills language={language} shelf={shelf} busy={busy} mayUpdate={list.canAdd && !shared.readOnly} onReview={onReview}
          skills={group.entries.flatMap(({ item }) => item.kind === 'agent-skill' ? [loadedSkill(item)] : [])} /> : group.entries.map(row)}</section>)}
    {shared.hidden > 0 && <p className="extension-note">{t('hidden').replace('{n}', String(shared.hidden))}</p>}
  </div>;
}

const kindTitle = { 'agent-skill': 'skills', plugin: 'plugins', role: 'roles', skill: 'checksTab' } as const;
const waitingText = ({ waiting }: PluginDuty['plugins'][number], t: ReturnType<typeof extensionCopy>) => waiting.length
  ? t('waitingFor').replace('{names}', waiting.slice(0, 6).join(', ') + (waiting.length > 6 ? ` +${waiting.length - 6}` : '')) : t('allAllowed');

/** Owners and admins turn the duty on and off. A newer version of the app never raises it for the others on its own. */
function Duty({ item, plugin, language, busy, onChange }: { item: Extract<TeamExtensionItem, { kind: 'plugin' }>; plugin?: ExtensionState; language: LanguagePreference; busy: boolean;
  onChange: (item: TeamExtensionItem) => void }) {
  const t = extensionCopy(language), { required, ...free } = item, newer = plugin && !plugin.blocked && newerVersion(plugin.version, item.version);
  return <div className="extension-share">
    <p>{t(required ? 'releaseInfo' : 'requireInfo')}</p>
    <button type="button" className="secondary-button" disabled={busy} onClick={() => onChange(required ? free : { ...item, required: true })}>{t(required ? 'release' : 'makeRequired')}</button>
    {required && newer && <button type="button" className="text-button" disabled={busy} onClick={() => onChange({ ...item, version: plugin.version })}>{t('requireNewer').replace('{version}', plugin.version)}</button>}
  </div>;
}

const actionOf = (item: TeamExtensionItem, status: ExtensionStatus) => status === 'differs' ? item.kind === 'plugin' ? 'review' : 'align'
  : item.kind === 'plugin' ? 'install' : 'adopt';

function ExtensionRow({ id, item, title, text, open, busy, meta, actions, onToggle, children }: {
  id: string; item: TeamExtensionItem; title: string; text?: string; open: boolean; busy: boolean; meta: ReactNode; actions: ReactNode;
  onToggle: () => void; children: ReactNode;
}) {
  return <article data-extension={id}>
    <ExtensionIcon item={item} />
    <div>
      <h3><button type="button" className="extension-title" disabled={busy} aria-expanded={open} onClick={onToggle}>
        <bdi>{title}</bdi><ChevronDown size={16} aria-hidden /></button></h3>
      {text && (!open || item.kind === 'plugin') && <p className="extension-excerpt"><bdi>{text}</bdi></p>}
      <div className="extension-facts">{meta}</div>
    </div>
    <div className="extension-actions">{actions}</div>
    {open && <section aria-label={title}>{children}</section>}
  </article>;
}

function Content({ item, language }: { item: Exclude<TeamExtensionItem, { kind: 'agent-skill' }>; language: LanguagePreference }) {
  const t = extensionCopy(language), role = roleCopy(language);
  if (item.kind === 'plugin') return <dl><div><dt>{t('version')}</dt><dd>{item.version}</dd></div></dl>;
  if (item.kind === 'role') return <dl>
    <div><dt>{role('instructions')}</dt><dd className="extension-mission"><bdi>{item.mission}</bdi></dd></div>
    <div><dt>{role('mode')}</dt><dd>{role(item.mode)}</dd></div>
  </dl>;
  return <>
    <strong>{t('checks')}</strong>
    <ul>{item.criteria.map(line => <li key={line}><bdi>{line}</bdi></li>)}</ul>
    <dl><div><dt>{t('source')}</dt><dd>{t(item.source === 'built-in' ? 'bundled' : 'ownFile')}
      {item.origin && <small dir="ltr">{item.origin}</small>}</dd></div></dl>
  </>;
}

/** Aligning replaces the own text, so it stays readable until then. Whoever may change the entry can also go the other way. */
function Yours({ item, library, ...props }: Shared & { item: Extract<TeamExtensionItem, { kind: 'role' | 'skill' }>; library: DeviceLibrary }) {
  const own = item.kind === 'role' ? ownRole(item, library) : library.skills.find(skill => skill.role === item.role);
  if (!own) return null;
  const mine = 'mission' in own ? sharedRole(own) : sharedSkill(own);
  return <details className="extension-yours"><summary>{extensionCopy(props.language)('yours')}</summary>
    <Content item={mine} language={props.language} /><ShareExtension item={mine} {...props} /></details>;
}

function Setup({ item, plugin, library, project, language, busy, run, onPlugin, onManage }: Omit<Shared, 'shared'> & {
  item: Exclude<TeamExtensionItem, { kind: 'agent-skill' }>; plugin?: ExtensionState; library: DeviceLibrary; project?: RoleScope;
  onPlugin: (entry: ExtensionState, action: ExtensionChange['action']) => Promise<void>; onManage?: (target: LibraryTarget) => void;
}) {
  const t = extensionCopy(language), field = useId();
  const own = item.kind === 'role' ? ownRole(item, library) : undefined;
  const free = library.agents.filter(agent => !library.roles.some(role => role.agentId === agent.id));
  const [agent, setAgent] = useState('');
  const agentId = own?.agentId ?? (free.some(entry => entry.id === agent) ? agent : free[0]?.id);
  if (item.kind === 'plugin') return plugin ? <button type="button" className="primary-button" disabled={busy}
    onClick={() => void onPlugin(plugin, 'install')}>{t('allow')}</button> : null;
  if (item.kind === 'role' && !agentId) return <p role="status">{t('noAgent')}{onManage && <>{' '}
    <button type="button" className="text-button" disabled={busy} onClick={() => onManage({ panel: 'roles' })}>{t('manage')}</button></>}</p>;
  return <div className="extension-setup">
    {item.kind === 'role' && !own && <label htmlFor={field}>{t('chooseAgent')}
      <select id={field} value={agentId} disabled={busy} onChange={event => setAgent(event.target.value)}>
        {free.map(entry => <option key={entry.id} value={entry.id}>{[entry.name, entry.model].filter(Boolean).join(' · ')}</option>)}
      </select></label>}
    <button type="button" className="primary-button" disabled={busy || !project} onClick={() => void run(async () => {
      if (item.kind === 'role') await adoptRole(project!, item, agentId!);
      else await adoptSkill(project!, item);
    })}>{t(actionOf(item, own || library.skills.some(skill => item.kind === 'skill' && skill.role === item.role) ? 'differs' : 'missing'))}</button>
  </div>;
}

function Drop({ language, busy, onDrop }: { language: LanguagePreference; busy: boolean; onDrop: () => Promise<boolean> }) {
  const t = extensionCopy(language);
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className="text-button extension-drop" disabled={busy} onClick={() => setAsking(true)}>{t('drop')}</button>;
  return <div className="extension-share">
    <p>{t('dropInfo')}</p>
    <button type="button" className="secondary-button" autoFocus disabled={busy} onClick={() => void onDrop()}>{t('drop')}</button>
    <button type="button" className="text-button" disabled={busy} onClick={() => setAsking(false)}>{t('cancel')}</button>
  </div>;
}
