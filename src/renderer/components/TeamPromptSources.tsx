import { useId, useLayoutEffect, useRef, useState } from 'react';
import { checkedTeamAgent, sameTeamAgent, type TeamAgentSetting } from '../../shared/team-card-agent';
import { containsPrivateProjectName } from '../../shared/team-project-profile';
import type { TeamPromptScope } from '../../shared/team-prompts';
import type { LanguagePreference } from '../language';
import { teamAgentName } from '../team-card-agent-view';
import { useUiLanguage } from '../ui-language';
import { personalPromptText } from './personal-prompt-language';
import { teamPromptSourcesText } from './team-prompt-sources-language';
import { readConfirmedProject } from './useTeamProjectRead';
import './team-prompt-sources.css';

type Props = {
  scope: TeamPromptScope;
  kind: 'models' | 'ideas';
  question: string;
  limit: number;
  disabled: boolean;
  onDraft: (text: string) => void;
};
type Source = { id: string; name: string; agent?: TeamAgentSetting };
type View = { stage: 'closed' | 'loading' | 'checking' | 'changed' | 'unavailable' }
  | { stage: 'ready'; rows: Source[]; access: string; selected: Set<string>; shown: number };
const page = 32;

function visibleName(value: string) {
  return typeof value === 'string' && value.trim() && value.length <= 200 && value !== '[Sensitive title hidden]' &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(value) && !containsPrivateProjectName(value);
}

// Keep only the fields that can appear in the draft. Never retain cards, descriptions or private review notes.
async function sources(scope: TeamPromptScope, kind: Props['kind']): Promise<Source[]> {
  if (kind === 'models') {
    const { columns } = await window.studio.teamBoard({ ...scope, cards: 'first' });
    return columns.filter(column => visibleName(column.name)).map(({ id, name, agent }) => ({
      id, name, agent: agent && checkedTeamAgent({ kind: agent.kind, model: agent.model, effort: agent.effort }),
    }));
  }
  const list = await window.studio.teamIdeas(scope);
  if (!list || list.projectId !== scope.projectId) throw Error();
  return list.ideas.filter(idea => idea.taken === false && !idea.hidden && idea.split?.role !== 'source' && visibleName(idea.title))
    .map(({ id, title }) => ({ id, name: title }));
}

function unchanged(selection: Source[], rows: Source[]) {
  const current = new Map(rows.map(row => [row.id, row]));
  return selection.every(({ id, name, agent }) => {
    const row = current.get(id);
    return row?.name === name && sameTeamAgent(row.agent, agent);
  });
}

export function TeamPromptSources(props: Props) {
  const language = useUiLanguage();
  const { workspaceId, projectId, expectedMemberId } = props.scope;
  // A return to the same account or question starts with a closed, empty picker.
  const key = JSON.stringify([workspaceId, projectId, expectedMemberId, props.kind, props.question, props.limit, props.disabled, language]);
  return <SourcePicker key={key} {...props} language={language} />;
}

function SourcePicker({ scope, kind, question, limit, disabled, onDraft, language }: Props & { language: LanguagePreference }) {
  const t = teamPromptSourcesText(language);
  const hint = t(kind === 'models' ? 'modelsHint' : 'ideasHint');
  const panel = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const request = useRef<symbol>(undefined);
  useLayoutEffect(() => () => { request.current = undefined; }, []);
  const [view, setView] = useState<View>({ stage: 'closed' });
  const open = view.stage !== 'closed';

  function line({ name, agent }: Source) {
    const title = JSON.stringify(name);
    if (kind === 'ideas') return title;
    if (!agent) return title + ' · ' + t('noAgent');
    return [title, teamAgentName(language, agent), !agent.model && t('noModel'), !agent.effort && t('noEffort')]
      .filter(Boolean).join(' · ');
  }
  const selected = view.stage === 'ready' ? view.rows.filter(row => view.selected.has(row.id)) : [];
  const draft = selected.length ? [question, '', hint, ...selected.map(row => '- ' + line(row))].join('\n') : question;
  const tooLong = draft.length > limit;

  function close() {
    request.current = undefined;
    setView({ stage: 'closed' });
    trigger.current?.focus();
  }

  async function load() {
    const checking = view.stage === 'ready';
    if (disabled || request.current || (checking && (!selected.length || tooLong))) return;
    const token = request.current = Symbol();
    setView({ stage: checking ? 'checking' : 'loading' });
    trigger.current?.focus();
    try {
      // Membership suffices for a private draft. Verify it on both sides of each explicit read.
      const { data } = await readConfirmedProject(scope, async (target, { member, project }) => {
        if (token !== request.current || project.archived) throw Error();
        const access = JSON.stringify([member.role, project.canReadCode, project.canEditDraft, project.canManageTask,
          project.canStartAgent, project.canShareResult, project.canProposePlan, project.canAcceptPlan]);
        if (checking && view.access !== access) throw Error();
        const rows = await sources(target, kind);
        if (token !== request.current || new Set(rows.map(row => row.id)).size !== rows.length) throw Error();
        return { rows, access };
      });
      if (token !== request.current) return;
      if (!checking) setView({ stage: 'ready', ...data, selected: new Set(), shown: page });
      else if (!unchanged(selected, data.rows)) setView({ stage: 'changed' });
      else {
        close();
        onDraft(draft);
      }
    } catch {
      if (token === request.current) setView({ stage: 'unavailable' });
    } finally {
      if (token === request.current) request.current = undefined;
    }
  }

  return <div className="team-prompt-sources" onKeyDown={event => {
    if (event.key === 'Enter' && event.repeat) {
      event.preventDefault();
      event.stopPropagation();
    }
    if (open && event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }}>
    <button type="button" className="text-button" ref={trigger} disabled={disabled}
      aria-expanded={open} aria-controls={panel} onClick={() => open ? close() : void load()}>
      {t(open ? 'close' : kind)}
    </button>
    <div id={panel} hidden={!open}>
      {(view.stage === 'loading' || view.stage === 'checking') && <p role="status">{t(view.stage)}</p>}
      {(view.stage === 'changed' || view.stage === 'unavailable') && <>
        <p role="alert">{t(view.stage)}</p>
        <button type="button" className="text-button" onClick={() => void load()}>{personalPromptText(language)('reload')}</button>
      </>}
      {view.stage === 'ready' && (!view.rows.length ? <p role="status">{t(kind === 'models' ? 'emptyModels' : 'emptyIdeas')}</p> : <>
        <p id={panel + '-hint'}>{hint}</p>
        <div className="team-prompt-options" role="group" aria-labelledby={panel + '-hint'}>
          {view.rows.slice(0, view.shown).map((row, index) => <label key={row.id}>
            <input type="checkbox" form="" checked={view.selected.has(row.id)}
              autoFocus={view.shown > page && index === view.shown - page}
              onChange={event => {
                const selected = new Set(view.selected);
                if (event.currentTarget.checked) selected.add(row.id);
                else selected.delete(row.id);
                setView({ ...view, selected });
              }} />
            <bdi>{line(row)}</bdi>
          </label>)}
          {view.shown < view.rows.length && <button type="button" className="text-button"
            onClick={() => setView({ ...view, shown: view.shown + page })}>{t('more')}</button>}
        </div>
        <div className="team-prompt-insert">
          <span role="status">{draft.length} / {limit} {tooLong && t('tooLong')}</span>
          <button type="button" className="secondary-button small" disabled={!selected.length || tooLong}
            onClick={() => void load()}>{t('insert')}</button>
        </div>
      </>)}
    </div>
  </div>;
}
