import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Blocks, BookOpen, Box, ChartColumn, ChevronDown, ListChecks, Plus, Puzzle, Search, UserRound, UserRoundCheck, UsersRound, X } from 'lucide-react';
import type { SpecialistRole } from '../../shared/card-specialists';
import type { ProjectRole, RoleScope } from '../../shared/custom-roles';
import type { ExtensionChange, ExtensionState } from '../../shared/extensions';
import { builtInReviews, type ReviewSkill } from '../../shared/review-skills';
import type { SkillFailure } from '../../shared/skill-library';
import type { TeamExtensionItem } from '../../shared/team-extensions';
import type { LanguagePreference } from '../language';
import { noLibrary, readLibrary, sharedPlugin, sharedRole, sharedSkill, type DeviceLibrary, type ExtensionFailure, type LibraryPanel,
  type LibraryTarget, type SharedExtensions } from '../team-extensions';
import { useSkillShelf } from '../use-skill-shelf';
import { blockPhrases } from '../building-block-language';
import { BuildingBlocks, hasBlocks } from './BuildingBlocks';
import { extensionCopy, extensionFailures } from './extension-copy';
import { PluginAccess, ProjectExtensions, sharedEntry, ShareExtension } from './ProjectExtensions';
import { roleCopy, roleTemplates, usesTemplate, type RoleTemplate } from './role-copy';
import { UsedSkills } from './SkillCells';
import { SkillLibrary } from './SkillLibrary';
import { SkillReview, type SkillReviewRequest } from './SkillReview';
import { skillLibraryCopy } from './skill-library-copy';
import { skillIcons } from './skill-icons';
import './extensions.css';

const icons = { project: UsersRound, mine: UserRound, skills: BookOpen, plugins: Puzzle, roles: UserRoundCheck, checks: ListChecks, blocks: Blocks };
type Tab = keyof typeof icons;
const used = ['project', 'mine'] as const, offered = ['skills', 'plugins', 'roles', 'checks'] as const, made = ['blocks'] as const;
/** The page in the project keeps its own name for the questions. */
const panels = { checks: 'skills', roles: 'roles' } as const;
const checkRoles: SpecialistRole[] = ['design', 'disclosure', 'qa', 'architecture'];

/** The public place a skill was loaded from. Its fixed revision stays in the details. */
const repository = (origin?: string) => /^https:\/\/github\.com\/([^/]+\/[^/]+)\//.exec(origin ?? '')?.[1];

export type { LibraryTarget };

/** How many entries of the project this device could set up. */
export function MissingExtensions({ shared, language }: { shared?: SharedExtensions; language: LanguagePreference }) {
  if (!shared?.missing) return null;
  return <span className="extension-count" role="img" aria-label={extensionCopy(language)('waiting').replace('{n}', String(shared.missing))}>{shared.missing}</span>;
}
export function ExtensionCatalog({ language, project, projectName, shared, manager, onClose, onManage, onOpenCard }: {
  language: LanguagePreference; project?: RoleScope; projectName?: string; shared?: SharedExtensions;
  /** The team's manager can run on this device. */ manager?: boolean;
  onClose: () => void; onManage?: (target: LibraryTarget) => void; onOpenCard?: (cardId: string) => void;
}) {
  const t = extensionCopy(language), role = roleCopy(language), b = blockPhrases.speak(language);
  const dialog = useRef<HTMLDialogElement>(null);
  const [entries, setEntries] = useState<ExtensionState[]>();
  const [chosen, setTab] = useState<Tab>();
  // What the team uses comes first, once its server knows such a list.
  const tab = chosen ?? (shared && shared.state !== 'unsupported' ? 'project' : 'skills');
  const [review, setReview] = useState<SkillReviewRequest>();
  const cameFrom = useRef<Element | null>(null);
  const [details, setDetails] = useState<string>();
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [held, setHeld] = useState<{ scope?: string; library: DeviceLibrary }>({ library: noLibrary });
  const [read, setRead] = useState(0);
  const searchField = useRef<HTMLInputElement>(null);
  const scope = project && JSON.stringify([project.projectId, project.team?.workspaceId, project.team?.expectedMemberId]);
  const library = held.scope === scope ? held.library : noLibrary;
  const shelf = useSkillShelf(project, shared), words = skillLibraryCopy(language);
  useEffect(() => {
    let current = true;
    if (project) void readLibrary(project).then(result => { if (current) setHeld({ scope, library: result }); });
    return () => { current = false; };
  }, [scope, read]);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => { element.close(); };
  }, []);
  useEffect(() => {
    let current = true;
    window.studio.extensionCatalog().then(result => { if (current) setEntries(result); },
      () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [shelf.view?.catalog.number]);
  const description = (entry: ExtensionState) => t(entry.id === 'studio-models' ? 'studio' : 'report');
  const matches = (...fields: string[]) => fields.some(field => field.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const filtered = !!query.trim();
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
  const canShare = !!shared?.list?.canAdd && !shared.readOnly;
  const inProject = (item: TeamExtensionItem) => sharedEntry(shared, item) && ' · ' + t('project');
  // What counts for everybody stands in its own list, so nothing appears twice.
  const mineOnly = tab === 'mine', alone = (item: TeamExtensionItem) => !mineOnly || !sharedEntry(shared, item);
  const ownSkills = mineOnly ? shelf.own.filter(skill => shelf.use(skill)?.by === 'mine' && matches(skill.title, skill.repository, skill.description)) : [];
  const checks = library.skills.filter(skill => (mineOnly || tab === 'checks') && alone(sharedSkill(skill))
    && matches(role(skill.role), ...skill.criteria, skillSource(skill), t('checksTab')));
  const roles = library.roles.filter(entry => (mineOnly || tab === 'roles') && alone(sharedRole(entry))
    && matches(entry.name, entry.mission, agentOf(entry), t('roles')));
  const problems = (['skills', 'roles'] as const).filter(key => library.problems[key] && (tab === (key === 'skills' ? 'checks' : key) || (mineOnly || tab === 'project') && library.problems[key] === 'failed'));
  const visible = entries?.filter(entry => (tab === 'plugins' || mineOnly && entry.installed && alone(sharedPlugin(entry)))
    && matches(entry.name, description(entry), entry.publisher, t('plugins')));
  // What comes with Branchloom stays on offer until the project uses it. Without a readable library that is unknown.
  const offers = (key: keyof typeof panels) => tab === key && (!project || held.scope === scope) && !library.problems[panels[key]];
  const known = checkRoles.filter(key => !project?.team || key === 'design' || manager && key === 'disclosure');
  const unused = known.filter(key => !library.skills.some(skill => skill.role === key));
  const checkOffers = unused.filter(key => offers('checks')
    && matches(role(key), t(`${key}About`), ...builtInReviews[key][language], t('bundled'), t('checksTab')));
  const roleOffers = (Object.keys(roleTemplates) as RoleTemplate[]).filter(key => offers('roles') && !usesTemplate(library.roles, key)
    && matches(role(key), t(`${key}About`), role(roleTemplates[key].mission), t('bundled'), t('roles')));
  const creates = (key: keyof typeof panels) => tab === key && library.problems[panels[key]] !== 'limited'
    && matches(t(key === 'roles' ? 'roles' : 'checksTab'), t(key === 'roles' ? 'ownRole' : 'ownSkill'), t(key === 'roles' ? 'ownRoleInfo' : 'ownSkillInfo'));
  const listed = { skills: ownSkills.length > 0, plugins: !!visible?.length, roles: roles.length > 0, checks: checks.length > 0 };
  const nothing = tab !== 'project' && tab !== 'skills' && tab !== 'blocks' && !Object.values(listed).some(Boolean) && !checkOffers.length && !roleOffers.length && !creates('checks') && !creates('roles');
  const group = (key: keyof typeof listed) => mineOnly && listed[key] && <h3 className="extension-group">{t(key === 'checks' ? 'checksTab' : key)}</h3>;
  const own = (key: keyof typeof panels) => creates(key) && <article data-library-panel={panels[key]}>
    <Plus size={22} aria-hidden />
    <div><h3>{t(key === 'roles' ? 'ownRole' : 'ownSkill')}</h3><p>{t(key === 'roles' ? 'ownRoleInfo' : 'ownSkillInfo')}</p>
      {!onManage && <small>{t('openProject')}</small>}</div>
    {onManage && <div className="extension-actions">
      <button type="button" className="secondary-button" disabled={busy} aria-label={t(key === 'roles' ? 'ownRole' : 'ownSkill')}
        onClick={() => onManage(key === 'roles' ? { panel: 'roles', start: 'own' } : { panel: 'skills', skill: unused[0], start: 'own' })}>{t('create')}</button>
    </div>}
  </article>;
  function show(next: Tab) { setTab(next); setFailure(undefined); setReview(undefined); closeDetails(); }
  function look(next: SkillReviewRequest) { cameFrom.current = document.activeElement; setFailure(undefined); setReview(next); }
  function leaveReview() { setFailure(undefined); setReview(undefined); }
  // The list was only hidden, so its button is still there.
  useEffect(() => { if (!review && cameFrom.current instanceof HTMLElement) { (cameFrom.current.isConnected ? cameFrom.current : searchField.current)?.focus(); cameFrom.current = null; } }, [review]);
  const pluginNames = new Map((entries ?? []).map(entry => [entry.id as string, entry.name]));
  async function change(entry: ExtensionState, action: ExtensionChange['action'], share = false) {
    if (busy) return;
    setBusy(true); setFailed(false); setFailure(undefined);
    try {
      setEntries(await window.studio.changeExtension({ id: entry.id, version: entry.version, action }));
      closeDetails();
      window.dispatchEvent(new CustomEvent('branchloom:extensions-changed', { detail: entry.id }));
      const item = sharedPlugin(entry);
      if (share && shared && !sharedEntry(shared, item)) {
        const reason = await shared.change({ action: 'put', item, expected: null });
        if (reason) setFailure(t(extensionFailures[reason]));
      }
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  async function perform<R extends string>(task: () => Promise<R | null | void>, say: (reason: R) => string): Promise<boolean> {
    if (busy) return false;
    setBusy(true); setFailure(undefined);
    try {
      const reason = await task();
      if (reason) setFailure(say(reason));
      return !reason;
    } catch { setFailure(t('taskFailed')); return false; }
    finally {
      setBusy(false);
      setRead(count => count + 1);
      // The shared list also reads itself again then, for example after somebody else changed the entry.
      window.dispatchEvent(new CustomEvent('branchloom:extensions-changed'));
    }
  }
  const run = (task: () => Promise<ExtensionFailure | null | void>) => perform(task, reason => t(extensionFailures[reason]));
  const runSkill = (task: () => Promise<SkillFailure | null>) => perform(task, reason => words.failure(reason));
  return <dialog ref={dialog} className="extension-library" aria-labelledby="extension-heading"
    onCancel={e => { e.preventDefault(); if (!busy) { if (review) leaveReview(); else if (details) closeDetails(); else onClose(); } }}>
    <header>
      <div><h2 id="extension-heading">{t('title')}</h2><p>{tab === 'blocks' ? b('Deine Bausteine liegen nur auf diesem Gerät.') : t(tab === 'project' ? 'projectDevice' : mineOnly ? shared ? 'mineDevice' : 'validFor' : 'libraryInfo')}</p></div>
      <button className="icon-button" disabled={busy} aria-label={t('close')} onClick={onClose}><X size={18}/></button>
    </header>
    <div className="extension-body">
      <nav className="extension-filters" aria-label={t('title')}>
        {([[t('installed'), used.filter(key => shared || key !== 'project')], [t('library'), offered], [b('Eigenes'), hasBlocks() ? made : []]] as const).filter(([, keys]) => keys.length > 0).map(([title, keys]) => <div key={title} role="group" aria-label={title}>
          <span aria-hidden>{title}</span>
          {keys.map(key => {
            const Icon = icons[key];
            return <button key={key} type="button" aria-pressed={tab === key} disabled={busy} onClick={() => show(key)}><Icon size={17} aria-hidden />
              {key === 'blocks' ? b('Bausteine') : t(key === 'checks' ? 'checksTab' : key === 'mine' && !shared ? 'thisProject' : key)}
              {key === 'project' && <MissingExtensions shared={shared} language={language} />}</button>;
          })}
        </div>)}
      </nav>
      <div className="extension-content">
        {review && <div className="extension-list">
          {failure && <p role="alert">{failure}</p>}
          <SkillReview key={JSON.stringify(review.sources)} language={language} review={review} project={project} shared={shared} shelf={shelf} plugins={pluginNames} busy={busy}
            share={run} install={runSkill} onBack={leaveReview} onPlugins={id => { show('plugins'); setQuery(''); setDetails(id); }} /></div>}
        <div className="extension-search" hidden={!!review}>
          <label><Search size={16} aria-hidden /><input ref={searchField} type="search" placeholder={t('search')} aria-label={t('search')}
            value={query} disabled={busy} onChange={event => { setQuery(event.target.value); closeDetails(); }}/></label>
        </div>
        {failed && <p role="alert">{t('error')}</p>}
        {failure && !review && <p role="alert">{failure}</p>}
        {problems.map(key => library.problems[key] === 'limited' ? <p key={key} role="status">{t('limited')}</p>
          : <p key={key} role="alert">{t(key === 'roles' ? 'rolesFailed' : 'skillsFailed')}{' '}
            <button type="button" className="text-button" disabled={busy}
              onClick={() => { searchField.current?.focus(); setRead(count => count + 1); }}>{t('reload')}</button></p>)}
        {nothing && !problems.length && entries && <p role="status">
          {t(filtered ? 'empty' : 'nothing')}{' '}{filtered ? <button type="button" className="text-button" disabled={busy}
            onClick={() => { setQuery(''); closeDetails(); searchField.current?.focus(); }}>{t('reset')}</button>
            : <button type="button" className="text-button" disabled={busy} onClick={() => show('skills')}>{t('browse')}</button>}</p>}
        <div aria-busy={busy || (!entries && !failed)} className="extension-list" hidden={!!review}>
          {tab === 'project' && shared && entries && (!project || held.scope === scope) && <ProjectExtensions language={language} shared={shared} busy={busy} run={run} plugins={entries}
            library={library} shelf={shelf} project={project} onPlugin={change} onManage={onManage} onReview={look}
            onBrowse={() => { show('skills'); setQuery(''); searchField.current?.focus(); }} matches={(_, text) => matches(...text)} />}
          {tab === 'skills' && <SkillLibrary language={language} shelf={shelf} query={query} plugins={pluginNames} onReview={look} onNarrow={() => setQuery('')} />}
          {tab === 'blocks' && <BuildingBlocks place={project} project={projectName} query={query} onOpenCard={onOpenCard} />}
          {group('skills')}
          {ownSkills.length > 0 && <UsedSkills language={language} skills={ownSkills} shelf={shelf} busy={busy} mayUpdate onReview={look} />}
          {group('plugins')}
          {visible?.map(entry => <article key={entry.id}>
            {entry.id === 'studio-models' ? <Box aria-hidden size={22}/> : <ChartColumn aria-hidden size={22}/>}
            <div>
              <h3><button type="button" className="extension-title" disabled={busy} aria-expanded={details === entry.id}
                onClick={() => toggle(entry.id)}>
                {entry.name}<ChevronDown size={16} aria-hidden /></button></h3>
              <p>{description(entry)}</p>
              <small>{entry.publisher} · {entry.installedVersion && entry.installedVersion !== entry.version &&
                <>v{entry.installedVersion} → </>}v{entry.version}{inProject(sharedPlugin(entry))}</small>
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
              <PluginAccess entry={entry} language={language} />
              {!entry.blocked && pending === entry.id && <>
                {canShare && !sharedEntry(shared, sharedPlugin(entry)) && <p>{t('requireInfo')}</p>}
                <div className="extension-steps">{canShare && !sharedEntry(shared, sharedPlugin(entry)) ? <>
                  <button className="primary-button" disabled={busy} onClick={() => void change(entry, 'install', true)}>{t('add')}</button>
                  <button className="secondary-button" disabled={busy} onClick={() => void change(entry, 'install')}>{t('mine')}</button></>
                  : <button className="primary-button" disabled={busy} onClick={() => void change(entry, 'install')}>{t('allow')}</button>}
                <button className="text-button" disabled={busy} onClick={closeDetails}>{t('cancel')}</button></div>
              </>}
              {shared && entry.installed && !entry.review && !entry.blocked && <ShareExtension item={sharedPlugin(entry)} language={language} shared={shared} busy={busy} run={run} />}
            </section>}
          </article>)}
          {group('roles')}
          {roles.map(entry => {
            const key = 'role:' + entry.id;
            return <LibraryEntry key={key} title={entry.name} text={entry.mission} source={<>{agentOf(entry) + ' · ' + t('projectRole')}{inProject(sharedRole(entry))}</>} icon={<UserRoundCheck size={22} aria-hidden />}
              open={details === key} busy={busy} onToggle={() => toggle(key)} manage={onManage && t('manage')} onManage={() => onManage?.({ panel: 'roles' })}>
              <dl>
                <div><dt>{role('instructions')}</dt><dd className="extension-mission"><bdi>{entry.mission}</bdi></dd></div>
                <div><dt>{role('agent')}</dt><dd>{agentOf(entry)}</dd></div>
                <div><dt>{role('mode')}</dt><dd>{role(entry.mode)}</dd></div>
                {entry.skills.length > 0 && <div><dt>{t('skills')}</dt><dd>{entry.skills.map(skill => role(skill)).join(', ')}</dd></div>}
                {entry.tools.length > 0 && <div><dt>{role('tools')}</dt><dd>{entry.tools.map(tool => role(tool)).join(', ')}</dd></div>}
                <div><dt>{t('source')}</dt><dd>{t('projectRole')}</dd></div>
              </dl>
              <small>{t('validFor')}</small>
              {shared && <ShareExtension item={sharedRole(entry)} language={language} shared={shared} busy={busy} run={run} />}
            </LibraryEntry>;
          })}
          {roleOffers.map(key => <LibraryEntry key={'template:' + key} title={role(key)} text={t(`${key}About`)} icon={<UserRoundCheck size={22} aria-hidden />}
            open={details === 'template:' + key} busy={busy} onToggle={() => toggle('template:' + key)}
            manage={onManage && t('setUp')} onManage={() => onManage?.({ panel: 'roles', start: key })}>
            <dl>
              <div><dt>{role('instructions')}</dt><dd className="extension-mission">{role(roleTemplates[key].mission)}</dd></div>
              {!project?.team && <div><dt>{role('tools')}</dt><dd>{role(roleTemplates[key].tool)}</dd></div>}
              <div><dt>{t('source')}</dt><dd>{t('bundled')}</dd></div>
            </dl>
            <small>{t('validFor')}</small>
          </LibraryEntry>)}
          {own('roles')}
          {group('checks')}
          {checks.map(skill => {
            const key = 'skill:' + skill.role, Icon = skillIcons[skill.role];
            return <LibraryEntry key={key} title={role(skill.role)} text={skill.criteria[0]!} source={<>{t('inUse')} · {skillSource(skill)}{inProject(sharedSkill(skill))}</>} icon={<Icon size={22} aria-hidden />}
              open={details === key} busy={busy} onToggle={() => toggle(key)} manage={onManage && t('manage')} onManage={() => onManage?.({ panel: 'skills', skill: skill.role })}>
              <strong>{t('checks')}</strong>
              <ul>{skill.criteria.map(line => <li key={line}><bdi>{line}</bdi></li>)}</ul>
              <dl><div><dt>{t('source')}</dt><dd>{skillSource(skill)}{skill.origin && <small dir="ltr">{skill.origin}</small>}</dd></div></dl>
              <small>{t('validFor')}</small>
              {shared && <ShareExtension item={sharedSkill(skill)} language={language} shared={shared} busy={busy} run={run} />}
            </LibraryEntry>;
          })}
          {checkOffers.map(key => {
            const Icon = skillIcons[key];
            return <LibraryEntry key={'skill:' + key} title={role(key)} text={t(`${key}About`)} icon={<Icon size={22} aria-hidden />}
              open={details === 'skill:' + key} busy={busy} onToggle={() => toggle('skill:' + key)}
              manage={onManage && t('setUp')} onManage={() => onManage?.({ panel: 'skills', skill: key, start: 'template' })}>
              <strong>{t('checks')}</strong>
              <ul>{builtInReviews[key][language].map(line => <li key={line}>{line}</li>)}</ul>
              <dl><div><dt>{t('source')}</dt><dd>{t('bundled')}</dd></div></dl>
              <small>{t('validFor')}</small>
            </LibraryEntry>;
          })}
          {own('checks')}
        </div>
      </div>
    </div>
  </dialog>;
}

function LibraryEntry({ title, text, source, icon, open, busy, manage, onToggle, onManage, children }: {
  title: string; text: string; source?: ReactNode; icon: ReactNode; open: boolean; busy: boolean; manage?: string;
  onToggle: () => void; onManage: () => void; children: ReactNode;
}) {
  return <article>
    {icon}
    <div>
      <h3><button type="button" className="extension-title" disabled={busy} aria-expanded={open} onClick={onToggle}>
        <bdi>{title}</bdi><ChevronDown size={16} aria-hidden /></button></h3>
      {!open && <><p className="extension-excerpt"><bdi>{text}</bdi></p>{source && <small>{source}</small>}</>}
    </div>
    {manage && <div className="extension-actions">
      <button type="button" className="secondary-button" disabled={busy} aria-label={title + ' · ' + manage} onClick={onManage}>{manage}</button>
    </div>}
    {open && <section aria-label={title}>{children}</section>}
  </article>;
}
