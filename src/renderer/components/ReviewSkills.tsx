import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronsRight } from 'lucide-react';
import type { DeviceManagerSettings } from '../../shared/device-manager';
import { agentRoleName, withProgram } from './AgentIdentity';
import type { SpecialistRole } from '../../shared/card-specialists';
import {
  maxCriteria, maxCriteriaLength, maxSkillLength,
  type ReviewScope, type ReviewSkill, type SkillRequest, type SkillResponse,
} from '../../shared/review-skills';
import type { LibraryTarget } from '../team-extensions';
import { useUiLanguage } from '../ui-language';
import { followupLabels } from './manager-followup-language';
import { skillLabels } from './review-skill-language';
import { roleCopy } from './role-copy';
import { skillIcons } from './skill-icons';
import './review-skills.css';

type Action = (request: ReviewScope) => Promise<SkillRequest>;
type LanguageKey = Parameters<ReturnType<typeof skillLabels>>[0];
type Source = Extract<SkillRequest, { action: 'preview' }>['from'];
const sourceName = (skill: ReviewSkill, t: ReturnType<typeof skillLabels>) =>
  skill.source === 'built-in' ? t('builtin') : skill.source === 'file' ? 'SKILL.md' : 'GitHub';

const examples = {
  design: { name: 'Anthropic · Frontend Design', url: 'https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/frontend-design/SKILL.md' },
  architecture: { name: 'Trail of Bits · Spec to Code', url: 'https://github.com/trailofbits/skills/blob/c8b882174a4a67ef0ff56ea9eb1f02fd62e764e5/plugins/spec-to-code-compliance/skills/spec-to-code-compliance/SKILL.md' },
};

function skillIssue(error: unknown): LanguageKey {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('SKILL_CHANGED')) return 'changed';
  if (message.includes('SKILL_URL')) return 'badSource';
  if (message.includes('SKILL_NETWORK')) return 'network';
  if (/SKILL_EMPTY|SKILL_INPUT/.test(message)) return 'badFile';
  return 'failed';
}

export function DesignSkillHint({ projectId, team }: ReviewScope) {
  const name = roleCopy(useUiLanguage());
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    let current = true;
    setLines([]);
    if (window.studio?.reviewSkills) void window.studio.reviewSkills({ projectId, team, action: 'list' })
      .then(reply => {
        if (current) setLines(reply.active.find(skill => skill.role === 'design')?.criteria ?? []);
      }).catch(() => undefined);
    return () => { current = false; };
  }, [projectId, team?.workspaceId, team?.expectedMemberId]);
  if (!lines.length) return null;
  return <details className="design-skill-hint"><summary>{name('design')} · {lines.length}</summary>
    {lines.map(line => <p key={line} dir="auto">{line}</p>)}
  </details>;
}

type ScopeProps = ReviewScope & { reveal?: Extract<LibraryTarget, { panel: 'skills' }>; managerRole?: 'owner' | 'deputy' | 'design-only'; onDesignChange?: () => void };

function Specialist({ profile, role, chosen, disabled, save }: {
  profile: DeviceManagerSettings; role: 'design' | 'disclosure'; chosen?: string | null;
  disabled: boolean; save: (id: string | null) => void;
}) {
  const language = useUiLanguage();
  const t = skillLabels(language);
  const target = role === 'design' ? 'design' : 'review';
  const available = profile.profiles.filter(item => item.id !== profile.agentId && item.role === target);
  const missing = !!chosen && !available.some(item => item.id === chosen);
  const auto = chosen === undefined && available.length === 1;
  return <div className="review-skill-profile">
    {profile.agentId ? <>
      <label>{t('specialist')} · {agentRoleName(target, language)}
        <select disabled={disabled} value={auto ? available[0]!.id : chosen ?? ''}
          onChange={event => save(event.currentTarget.value || null)}>
          <option value="">{t('manual')}</option>
          {missing && <option value={chosen!} disabled>{t('unavailable')}</option>}
          {available.map(item => <option key={item.id} value={item.id}>
            {withProgram(item.name, item.kind, language)}{item.model && ' · ' + item.model}
          </option>)}
        </select>
      </label>
      {(!available.length || auto || (!chosen && chosen !== null)) &&
        <small>{t(!available.length ? 'need' : auto ? 'automatic' : 'select')}</small>}
      {auto && <button className="text-button" type="button" disabled={disabled}
        onClick={() => save(available[0]!.id)}>{followupLabels(language)('pin')}</button>}
    </> : <small>{t('manager')}</small>}
  </div>;
}

function Skills({ reveal, managerRole, onDesignChange, ...props }: ScopeProps) {
  const language = useUiLanguage();
  const t = skillLabels(language), name = roleCopy(language);
  const [open, setOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null), file = useRef<HTMLInputElement>(null);
  const focusNext = useRef<'draft' | 'file'>(undefined);
  const [role, setRole] = useState<SpecialistRole>('design');
  const [state, setState] = useState<SkillResponse>();
  const [error, setError] = useState<LanguageKey>();
  const [url, setUrl] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const current = useRef(0);
  const panel = useRef<HTMLDivElement>(null);
  const rows: SpecialistRole[] = managerRole === 'design-only' ? ['design'] : props.team ? ['design', 'disclosure'] : ['design', 'disclosure', 'qa', 'architecture'];
  const [manager, setManager] = useState<DeviceManagerSettings>();
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const { team, projectId, assignmentId, assignmentRevision } = props;
    if (!open || !team || !managerRole || managerRole === 'design-only' || !window.studio.deviceManagerSettings) return;
    let valid = true;
    setManager(undefined);
    void window.studio.deviceManagerSettings({ workspaceId: team.workspaceId, memberId: team.expectedMemberId, projectId })
      .then(settings => {
        if (valid && settings?.projectId === projectId && settings.memberId === team.expectedMemberId &&
          settings.workspaceId === team.workspaceId && settings.deputy?.id === assignmentId &&
          settings.assignmentRevision === assignmentRevision && (!settings.deputy ||
            settings.deputy.active && settings.deputy.expiresAt > Date.now())) setManager(settings);
      }).catch(() => undefined);
    return () => { valid = false; };
  }, [open, refresh, props.projectId, props.team?.workspaceId, props.team?.expectedMemberId, managerRole,
    props.assignmentId, props.assignmentRevision]);
  const { active = [], draft } = state ?? {};
  const skill = active.find(value => value.role === role);
  const example = role === 'design' || role === 'architecture' ? examples[role] : undefined;
  const length = selected.map(index => draft?.criteria[index] ?? '').join('\n').length;

  async function send(action: Action) {
    const attempt = ++current.current;
    setBusy(true);
    setError(undefined);
    try {
      const request = await action(props);
      if (attempt !== current.current) return;
      const response = await window.studio.reviewSkills(request);
      if (attempt !== current.current) return;
      if (response.draft) focusNext.current = 'draft';
      setState(response);
      if (role === 'design' && (request.action === 'activate' || request.action === 'remove')) onDesignChange?.();
      setSelected(response.draft?.source === 'built-in' ? response.draft.criteria.map((_, i) => i) : []);
    } catch (reason) { if (attempt === current.current) setError(skillIssue(reason)); }
    finally { if (attempt === current.current) setBusy(false); }
  }

  // The first answer also draws these fields, so the focus waits until they are there and ready.
  useEffect(() => {
    if (!state || busy || !focusNext.current) return;
    (focusNext.current === 'draft' ? panel : file).current?.focus();
    focusNext.current = undefined;
  }, [state, busy]);

  const reload = () => send(async scope => ({ ...scope, action: 'list' }));
  const wanted = reveal?.skill && rows.includes(reveal.skill) ? reveal.skill : undefined;
  const arrive = () => send(async scope => {
    // Coming back to this page must not offer a template again that is in use by now.
    const offer = wanted && reveal?.start === 'template' &&
      !(await window.studio.reviewSkills({ ...scope, action: 'list' })).active.some(item => item.role === wanted);
    return offer ? { ...scope, action: 'preview', role: wanted, from: { source: 'built-in', language } } : { ...scope, action: 'list' };
  });
  useEffect(() => {
    if (reveal) {
      setOpen(true);
      trigger.current?.focus({preventScroll:true});
      trigger.current?.scrollIntoView?.({block:'start'});
      clearDraft();
      setImporting(reveal.start === 'own');
      focusNext.current = reveal.start === 'own' ? 'file' : undefined;
    }
    if (wanted) setRole(wanted);
    void arrive();
    return () => { current.current++; };
  }, [reveal]);
  const preview = (from: Source) => send(async scope => ({ ...scope, action: 'preview', role, from }));
  function clearDraft() {
    setState(old => old && { revision: old.revision, active: old.active });
    setSelected([]);
    setError(undefined);
    setUrl('');
  }
  const visible = active.filter(item => rows.includes(item.role));
  return <section className="review-skills">
    <h3>
      <button ref={trigger} type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{t('title')}</span>
        <small>{visible.length ? visible.map(skill => name(skill.role)).join(' · ') : t(managerRole === 'deputy' ? 'deputy' : managerRole === 'design-only' ? 'designChat' : props.team ? 'team' : 'local')}</small>
        <ChevronDown size={16} aria-hidden />
      </button>
    </h3>
    {open && <>
      <p>{t('scope')}</p>
      {busy && <small role="status">{t('working')}</small>}
      {error && <div className="review-skill-actions"><span role="alert">{t(error)}</span>
        <button type="button" disabled={busy} className="text-button" onClick={() => { setRefresh(n => n + 1); void (state ? reload() : arrive()); }}>{t('reload')}</button>
      </div>}
      {state && <div className="review-skill-editor">
        <div className="review-skill-roles">
          {rows.map(item => {
            const Icon = skillIcons[item];
            const chosen = active.some(skill => skill.role === item);
            return <button type="button" disabled={busy} key={item} aria-pressed={item === role}
              onClick={() => { setRole(item); clearDraft(); }}>
              <Icon size={16} aria-hidden /><span>{name(item)}</span>
              {chosen && <Check size={15} role="img" aria-label={t('active')} />}
            </button>;
          })}
        </div>
        <div className="review-skill-body" key={role} ref={panel} tabIndex={-1}>
          {draft ? <>
            <strong>{t('choose')}</strong>
            <small>{sourceName(draft, t)}{draft.source !== 'built-in' && <> · SHA-256 {draft.digest.slice(0, 12)}</>}</small>
            {draft.origin && <small className="review-skill-origin" dir="ltr">{draft.origin}</small>}
            <div className="review-skill-lines">
              {draft.criteria.map((line, index) => {
                const enabled = selected.includes(index);
                const tooLong = length + Number(length > 0) + line.length > maxCriteriaLength;
                return <label key={line}>
                  <input type="checkbox" checked={enabled} disabled={busy || (!enabled && (selected.length >= maxCriteria || tooLong))}
                    onChange={() => setSelected(enabled ? selected.filter(id => id !== index) : [...selected, index].sort((a, b) => a - b))} />
                  <span dir="auto">{line}</span>
                </label>;
              })}
            </div>
            <div className="review-skill-actions">
              <small aria-live="polite">{selected.length}/{maxCriteria}{draft.source !== 'built-in' && <> · {length}/{maxCriteriaLength}</>}</small>
              <button type="button" disabled={busy} className="text-button" onClick={clearDraft}>{t('cancel')}</button>
              <button type="button" disabled={busy || !selected.length || length > maxCriteriaLength} className="primary-button"
                onClick={() => void send(async scope => ({ ...scope, revision: state.revision, action: 'activate',
                  ticket: draft.ticket, selected, confirmed: true }))}>{t(skill ? 'replace' : 'activate')}</button>
            </div>
          </> : <>
            {manager && (role === 'design' || role === 'disclosure') && <Specialist profile={manager}
              role={role} chosen={state.reviewers?.[role]} disabled={busy}
              save={agentId => void send(async scope => ({
                ...scope, action: 'reviewer', role, agentId, revision: state.revision,
                managerId: manager.agentId!, managerRevision: manager.revision,
              }))} />}
            <div className="review-skill-actions">
              <strong>{skill ? sourceName(skill, t) : t('none')}</strong>
              {skill && <button type="button" className="text-button" disabled={busy}
                onClick={() => void send(async scope => ({ ...scope, action: 'remove', revision: state.revision, role }))}>
                {t('remove')}</button>}
            </div>
            {skill?.origin && <small className="review-skill-origin" dir="ltr">{skill.origin}</small>}
            {skill && <ul>{skill.criteria.map(line => <li key={line} dir="auto">{line}</li>)}</ul>}
            <button type="button" className="text-button" disabled={busy}
              onClick={() => void preview({ source: 'built-in', language })}>{t('builtin')}<ChevronsRight size={14} aria-hidden /></button>
            <details open={importing} onToggle={event => setImporting(event.currentTarget.open)}><summary>{t('import')}</summary>
              <p>{t('notice')}</p>
              <label className="secondary-button review-skill-file">{t('file')}
                <input ref={file} className="sr-only" type="file" accept=".md" disabled={busy} onChange={event => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  if (!file) return;
                  void send(async scope => {
                    if (file.size > maxSkillLength || file.name !== 'SKILL.md') throw new Error('SKILL_INPUT');
                    let markdown: string;
                    try { markdown = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
                    catch { throw new Error('SKILL_INPUT'); }
                    return { ...scope, action: 'preview', role, from: { source: 'file', markdown } };
                  });
                }} />
              </label>
              {example && <button className="text-button" type="button" disabled={busy}
                onClick={() => setUrl(example.url)}>{t('example')} · {example.name}</button>}
              <label>{t('url')}<input type="url" autoComplete="off" disabled={busy}
                maxLength={480} placeholder="https://github.com/…/blob/main/…/SKILL.md"
                value={url} onChange={event => setUrl(event.target.value)} /></label>
              <button className="secondary-button" type="button" disabled={busy || !url.trim()}
                onClick={() => void preview({ source: 'github', url: url.trim() })}>{t('load')}</button>
            </details>
          </>}
        </div>
      </div>}
    </>}
  </section>;
}

export function ReviewSkills({ reveal, projectId, team, managerRole, assignmentId, assignmentRevision, onDesignChange }: ScopeProps) {
  if (typeof window !== 'undefined' && !window.studio?.reviewSkills) return null;
  return <Skills key={JSON.stringify([projectId, team?.workspaceId, team?.expectedMemberId, managerRole, assignmentId, assignmentRevision])}
    projectId={projectId} team={team} managerRole={managerRole} assignmentId={assignmentId} assignmentRevision={assignmentRevision}
    reveal={reveal} onDesignChange={onDesignChange} />;
}
