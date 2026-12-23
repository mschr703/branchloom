import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Box, ChartColumn, Search, BookOpen, UserRoundCheck, X, LayoutGrid, Puzzle, MonitorCheck, ChevronDown } from 'lucide-react';
import type { SpecialistRole } from '../../shared/card-specialists';
import type { ProjectRole, RoleLibrary, RoleScope } from '../../shared/custom-roles';
import type { ExtensionChange, ExtensionState } from '../../shared/extensions';
import type { ReviewSkill } from '../../shared/review-skills';
import type { LanguagePreference } from '../language';
import { extensionCopy } from './extension-copy';
import { roleCopy } from './role-copy';
import './extensions.css';

const categories = { catalog: LayoutGrid, plugins: Puzzle, skills: BookOpen, roles: UserRoundCheck, installed: MonitorCheck };
const topics = ['planning', 'design', 'development', 'reviewing'] as const;
type Topic = typeof topics[number];
const areas: Record<ExtensionState['id'] | LibraryPanel, Topic[]> = {
  'studio-models': ['design', 'development'],
  'repository-report': ['development', 'reviewing'],
  skills: ['reviewing', 'design'],
  roles: ['planning', 'reviewing'],
};

const skillTopics: Record<SpecialistRole, Topic[]> = {
  design: ['design', 'reviewing'], disclosure: ['planning', 'reviewing'],
  qa: ['development', 'reviewing'], architecture: ['planning', 'development'],
};
/** The public place a skill was loaded from. Its fixed revision stays in the details. */
const repository = (origin?: string) => /^https:\/\/github\.com\/([^/]+\/[^/]+)\//.exec(origin ?? '')?.[1];

type Library = { skills: ReviewSkill[]; roles: ProjectRole[]; agents: RoleLibrary['agents']; problems: Partial<Record<LibraryPanel, 'limited' | 'failed'>> };
const noLibrary: Library = { skills: [], roles: [], agents: [], problems: {} };

/** Reads what this project already uses on this device. Without the needed rights nothing is shown. */
async function readLibrary(project: RoleScope): Promise<Library> {
  const [skills, roles] = await Promise.allSettled([
    window.studio.reviewSkills({ ...project, action: 'list' }), window.studio.customRoles({ ...project, action: 'list' })]);
  const problem = (result: PromiseSettledResult<unknown>) => result.status === 'fulfilled' ? undefined
    : /SKILL_ACCESS|Project access changed/.test(String(result.reason)) ? 'limited' as const : 'failed' as const;
  return { skills: skills.status === 'fulfilled' ? skills.value.active : [],
    roles: roles.status === 'fulfilled' ? roles.value.roles : [], agents: roles.status === 'fulfilled' ? roles.value.agents : [],
    problems: { skills: problem(skills), roles: problem(roles) } };
}

export type LibraryPanel = 'skills' | 'roles';
export function ExtensionCatalog({ language, project, onClose, onManage }: {
  language: LanguagePreference; project?: RoleScope; onClose: () => void; onManage?: (target: LibraryPanel) => void;
}) {
  const t = extensionCopy(language), role = roleCopy(language);
  const dialog = useRef<HTMLDialogElement>(null);
  const [entries, setEntries] = useState<ExtensionState[]>();
  const [tab, setTab] = useState<keyof typeof categories>('catalog');
  const [topic, setTopic] = useState<Topic | ''>('');
  const [details, setDetails] = useState<string>();
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState<{ scope?: string; library: Library }>({ library: noLibrary });
  const [read, setRead] = useState(0);
  const searchField = useRef<HTMLInputElement>(null);
  const scope = project && JSON.stringify([project.projectId, project.team?.workspaceId, project.team?.expectedMemberId]);
  const library = held.scope === scope ? held.library : noLibrary;
  useEffect(() => {
    let current = true;
    if (project) void readLibrary(project).then(result => { if (current) setHeld({ scope, library: result }); });
    return () => { current = false; };
  }, [scope, read]);
  useEffect(() => {
    let current = true;
    const element = dialog.current!;
    element.showModal();
    window.studio.extensionCatalog().then(result => { if (current) setEntries(result); },
      () => { if (current) setFailed(true); });
    return () => { current = false; element.close(); };
  }, []);
  const description = (entry: ExtensionState) => t(entry.id === 'studio-models' ? 'studio' : 'report');
  const matches = (...fields: string[]) => fields.some(field => field.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const about = (list: Topic[]) => !topic || list.includes(topic);
  const applies = (id: keyof typeof areas) => about(areas[id]);
  const filtered = !!topic || !!query.trim();
  function toggle(key: string) {
    setPending(undefined);
    setDetails(details === key ? undefined : key);
  }
  function closeDetails() {
    setPending(undefined);
    setDetails(undefined);
  }
  const skillSource = ({ source, origin }: ReviewSkill) => source === 'built-in' ? t('bundled') : source === 'file' ? t('ownFile') + ' · SKILL.md'
    : ['GitHub', repository(origin)].filter(Boolean).join(' · ');
  const agentOf = (entry: ProjectRole) => {
    const agent = library.agents.find(item => item.id === entry.agentId);
    return agent ? [agent.name, agent.model].filter(Boolean).join(' · ') : role('unavailable');
  };
  const inUse = tab === 'catalog' || tab === 'installed';
  const skills = library.skills.filter(skill => (inUse || tab === 'skills') && about(skillTopics[skill.role])
    && matches(role(skill.role), ...skill.criteria, skillSource(skill), t('skills')));
  const roles = library.roles.filter(entry => (inUse || tab === 'roles')
    && about([...areas.roles, ...entry.skills.flatMap(skill => skillTopics[skill].filter(item => item === 'design'))])
    && matches(entry.name, entry.mission, agentOf(entry), t('roles')));
  const problems = (['skills', 'roles'] as const).filter(key => library.problems[key] && (tab === key || inUse && library.problems[key] === 'failed'));
  const visible = entries?.filter(entry => (tab === 'catalog' || tab === 'plugins' || (tab === 'installed' && entry.installed))
    && applies(entry.id) && matches(entry.name, description(entry), entry.publisher, t('plugins')));
  const panels = (['skills','roles'] as const).filter(key => (tab === 'catalog' || tab === key)
    && applies(key) && matches(t(key), t(key === 'roles' ? 'rolesInfo' : 'skillsInfo')));
  async function change(entry: ExtensionState, action: ExtensionChange['action']) {
    if (busy) return;
    setBusy(true); setFailed(false);
    try {
      setEntries(await window.studio.changeExtension({ id: entry.id, version: entry.version, action }));
      closeDetails();
      window.dispatchEvent(new CustomEvent('branchloom:extensions-changed', { detail: entry.id }));
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="extension-library" aria-labelledby="extension-heading"
    onCancel={e => { e.preventDefault(); if (!busy) { if (details) closeDetails(); else onClose(); } }}>
    <header>
      <div><h2 id="extension-heading">{t('title')}</h2><p>{t('device')}</p></div>
      <button className="icon-button" disabled={busy} aria-label={t('close')} onClick={onClose}><X size={18}/></button>
    </header>
    <div className="extension-body">
      <nav className="extension-filters" aria-label={t('title')}>
        {(Object.keys(categories) as (keyof typeof categories)[]).map(key => {
          const Icon = categories[key];
          return <button key={key} type="button" aria-pressed={tab === key} disabled={busy}
            onClick={() => { setTab(key); closeDetails(); }}><Icon size={17} aria-hidden />{t(key)}</button>;
        })}
      </nav>
      <div className="extension-content">
        <div className="extension-search">
          <label><Search size={16} aria-hidden /><input ref={searchField} type="search" placeholder={t('search')} aria-label={t('search')}
            value={query} disabled={busy} onChange={event => { setQuery(event.target.value); closeDetails(); }}/></label>
          <select aria-label={t('topic')} disabled={busy} value={topic}
            onChange={e => { setTopic(e.target.value as Topic | ''); closeDetails(); }}>
            <option value="">{t('topics')}</option>
            {topics.map(key => <option value={key} key={key}>{t(key)}</option>)}
          </select>
        </div>
        {failed && <p role="alert">{t('error')}</p>}
        {problems.map(key => library.problems[key] === 'limited' ? <p key={key} role="status">{t('limited')}</p>
          : <p key={key} role="alert">{t(key === 'roles' ? 'rolesFailed' : 'skillsFailed')}{' '}
            <button type="button" className="text-button" disabled={busy}
              onClick={() => { searchField.current?.focus(); setRead(count => count + 1); }}>{t('reload')}</button></p>)}
        {!panels.length && !skills.length && !roles.length && !problems.length && visible?.length === 0 && <p role="status">
          {t(filtered ? 'empty' : 'nothing')}{filtered && <>{' '}<button type="button" className="text-button" disabled={busy}
            onClick={() => { setTopic(''); setQuery(''); closeDetails(); searchField.current?.focus(); }}>{t('reset')}</button></>}</p>}
        <div aria-busy={busy || (!entries && !failed)} className="extension-list">
          {visible?.map(entry => <article key={entry.id}>
            {entry.id === 'studio-models' ? <Box aria-hidden size={22}/> : <ChartColumn aria-hidden size={22}/>}
            <div>
              <h3><button type="button" className="extension-title" disabled={busy} aria-expanded={details === entry.id}
                onClick={() => toggle(entry.id)}>
                {entry.name}<ChevronDown size={16} aria-hidden /></button></h3>
              <p>{description(entry)}</p>
              <small>{entry.publisher} · {entry.installedVersion && entry.installedVersion !== entry.version &&
                <>v{entry.installedVersion} → </>}v{entry.version}</small>
              {entry.review && !entry.blocked && entry.installedVersion !== entry.version && <p>{t('accessSame')}</p>}
            </div>
            <div className="extension-actions">
              {entry.blocked ? <small role="status">{t('blocked')}</small> : (!entry.installed || entry.review) ? <button className="secondary-button" disabled={busy}
                aria-expanded={pending === entry.id} onClick={() => {
                  if (pending === entry.id) closeDetails();
                  else { setDetails(entry.id); setPending(entry.id); }
                }}>
                {t(entry.review ? 'review' : 'install')}</button>
                : <button className="secondary-button" disabled={busy}
                  onClick={() => void change(entry, entry.enabled ? 'disable' : 'enable')}>{t(entry.enabled ? 'disable' : 'enable')}</button>}
              {entry.installed && <button className="text-button" disabled={busy}
                onClick={() => void change(entry, 'remove')}>{t('remove')}</button>}
            </div>
            {details === entry.id && <section aria-label={entry.name}>
              <dl><div><dt>{t('source')}</dt><dd>{t('catalogSource')} · {entry.publisher} · {t('version')} {entry.version}</dd></div></dl>
              <strong>{t('access')}</strong>
              <ul>{entry.permissions.map(permission => <li key={permission}>
                {t(({ 'studio:discover': 'discovery', 'studio:read-selection': 'selection', 'git:read-tree': 'git' } as const)[permission])}
              </li>)}</ul>
              {!entry.blocked && pending === entry.id && <>
                <button className="primary-button" disabled={busy} onClick={() => void change(entry, 'install')}>{t('allow')}</button>
                <button className="text-button" disabled={busy} onClick={closeDetails}>{t('cancel')}</button>
              </>}
            </section>}
          </article>)}
          {skills.map(skill => {
            const key = 'skill:' + skill.role;
            return <LibraryEntry key={key} title={role(skill.role)} text={skill.criteria[0]!} source={skillSource(skill)} icon={<BookOpen size={22} aria-hidden />}
              open={details === key} busy={busy} onToggle={() => toggle(key)} manage={onManage && t('manage')} onManage={() => onManage?.('skills')}>
              <strong>{t('checks')}</strong>
              <ul>{skill.criteria.map(line => <li key={line}><bdi>{line}</bdi></li>)}</ul>
              <dl><div><dt>{t('source')}</dt><dd>{skillSource(skill)}{skill.origin && <small dir="ltr">{skill.origin}</small>}</dd></div></dl>
              <small>{t('validFor')}</small>
            </LibraryEntry>;
          })}
          {roles.map(entry => {
            const key = 'role:' + entry.id;
            return <LibraryEntry key={key} title={entry.name} text={entry.mission} source={agentOf(entry) + ' · ' + t('projectRole')} icon={<UserRoundCheck size={22} aria-hidden />}
              open={details === key} busy={busy} onToggle={() => toggle(key)} manage={onManage && t('manage')} onManage={() => onManage?.('roles')}>
              <dl>
                <div><dt>{role('instructions')}</dt><dd className="extension-mission"><bdi>{entry.mission}</bdi></dd></div>
                <div><dt>{role('agent')}</dt><dd>{agentOf(entry)}</dd></div>
                <div><dt>{role('mode')}</dt><dd>{role(entry.mode)}</dd></div>
                {entry.skills.length > 0 && <div><dt>{t('skills')}</dt><dd>{entry.skills.map(skill => role(skill)).join(', ')}</dd></div>}
                {entry.tools.length > 0 && <div><dt>{role('tools')}</dt><dd>{entry.tools.map(tool => role(tool)).join(', ')}</dd></div>}
                <div><dt>{t('source')}</dt><dd>{t('projectRole')}</dd></div>
              </dl>
              <small>{t('validFor')}</small>
            </LibraryEntry>;
          })}
          {panels.map(key => <article key={key} data-library-panel={key}>
            {key === 'roles' ? <UserRoundCheck size={22} aria-hidden /> : <BookOpen size={22} aria-hidden />}
            <div><h3>{t(key)}</h3><p>{t(key === 'roles' ? 'rolesInfo' : 'skillsInfo')}</p>
              {!onManage && <small>{t('openProject')}</small>}</div>
            {onManage && <div className="extension-actions">
              <button type="button" className="secondary-button" disabled={busy}
                aria-label={t(key) + ' · ' + t('manage')} onClick={() => onManage(key)}>{t('manage')}</button>
            </div>}
          </article>)}
        </div>
      </div>
    </div>
  </dialog>;
}

function LibraryEntry({ title, text, source, icon, open, busy, manage, onToggle, onManage, children }: {
  title: string; text: string; source: string; icon: ReactNode; open: boolean; busy: boolean; manage?: string;
  onToggle: () => void; onManage: () => void; children: ReactNode;
}) {
  return <article>
    {icon}
    <div>
      <h3><button type="button" className="extension-title" disabled={busy} aria-expanded={open} onClick={onToggle}>
        <bdi>{title}</bdi><ChevronDown size={16} aria-hidden /></button></h3>
      {!open && <><p className="extension-excerpt"><bdi>{text}</bdi></p><small>{source}</small></>}
    </div>
    {manage && <div className="extension-actions">
      <button type="button" className="secondary-button" disabled={busy} aria-label={title + ' · ' + manage} onClick={onManage}>{manage}</button>
    </div>}
    {open && <section aria-label={title}>{children}</section>}
  </article>;
}
