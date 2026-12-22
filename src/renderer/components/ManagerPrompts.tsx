import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { PlanningScope } from '../../shared/project-planning';
import { useUiLanguage } from '../ui-language';
import { managerPrompts, managerPromptText, type ManagerPrompt } from './manager-prompt-language';
import { ProjectPlanningButton } from './ProjectPlanning';
import { PersonalPrompts } from './PersonalPrompts';
import './manager-prompts.css';

type Props = {
  scope: PlanningScope;
  project: string;
  hasCards: boolean;
  partial?: boolean;
  disabled: boolean;
  text: string;
  pristine?: boolean;
  onDraft: (question: string) => void;
  onPlanApplied?: () => unknown;
};

/** Static text only. The existing composer owns sending, source previews and consent. */
export function ManagerPrompts({scope, project, hasCards, partial, disabled, text, pristine, onDraft, onPlanApplied}: Props) {
  const language = useUiLanguage();
  const t = managerPromptText(language);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [library, setLibrary] = useState(false);
  const [chosen, setChosen] = useState<ManagerPrompt>();
  const occupied = !!text && !pristine;
  useEffect(() => { if (!text) setChosen(undefined); }, [text]);
  function hint(key: ManagerPrompt) {
    if (key !== 'board') return t(`${key}Hint`);
    if (!hasCards) return t('empty');
    return (partial ? t('partial') + ' ' : '') + t(scope.team ? 'preview' : 'boardHint');
  }
  function pick(key: ManagerPrompt) {
    if (disabled || occupied || (key === 'board' && !hasCards)) return;
    setOpen(false);
    setChosen(key);
    onDraft(t(`${key}Question`));
  }
  return <div className="manager-prompts" onKeyDown={event => {
    if (open && event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus();
    }
  }}>
    <button type="button" className="text-button manager-prompts-toggle" ref={trigger}
      aria-expanded={open} aria-controls={id} disabled={disabled} onClick={() => setOpen(!open)}>
      {t('open')} <ChevronDown size={14} aria-hidden />
    </button>
    <div id={id} hidden={!open}>
      {open && <>
        <small>{t('scope')} · <bdi>{project}</bdi></small>
        {typeof window.studio?.personalPrompts === 'function' &&
          <button type="button" className="text-button personal-prompt-open" aria-haspopup="dialog"
            disabled={disabled} onClick={()=>setLibrary(true)}>{t('library')}</button>}
        {occupied && <p role="status">{t('occupied')}</p>}
        <div className="manager-prompts-list">
          {managerPrompts.map(key => <button key={key} type="button" className="text-button" data-question={key}
            aria-label={t(key)} aria-describedby={id + key} disabled={disabled || occupied || (key === 'board' && !hasCards)}
            onClick={() => pick(key)}>
            <span>{t(key)}</span><small id={id + key}>{hint(key)}</small>
          </button>)}
        </div>
      </>}
    </div>
    {library && <PersonalPrompts key={JSON.stringify([scope.projectId,scope.team?.workspaceId,scope.team?.expectedMemberId])}
      scope={scope} project={project} blocked={disabled || occupied} close={()=>setLibrary(false)}
      insert={message=>{
        if (disabled || occupied) return;
        setLibrary(false); setOpen(false); setChosen(undefined); onDraft(message);
      }} />}
    {!open && chosen && text && <div className="manager-prompts-note">
      <small role="status">{hint(chosen)}</small>
      {chosen === 'ideas' && <ProjectPlanningButton scope={{...scope,source:'ideas'}} language={language}
        disabled={disabled} onApplied={onPlanApplied} />}
    </div>}
  </div>;
}
