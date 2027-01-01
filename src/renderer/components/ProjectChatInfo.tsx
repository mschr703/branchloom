import { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, Info, X } from 'lucide-react';
import type { ChatOverview, ChatSource, ProjectChatReply } from '../../shared/project-chat';
import { useUiLanguage } from '../ui-language';
import { languageLocale } from '../language';
import { projectChatText } from './project-chat-language';
import { settingNote } from './setup-hint-language';
import { memoryText } from './memory-phrases-language';
import { ProjectChatContext } from './ProjectChatContext';

type Props = {
  reply: ProjectChatReply | null;
  previous?: { sources?: ChatSource[]; overview?: ChatOverview[]; indexedAt?: string | null; restored?: boolean };
  active: boolean;
  onOpenCard?: (id: string) => void;
  onOpenSession?: (id: string) => void;
  onOpenIdea?: (id: string) => void;
  onOpenNote?: (id: string) => void;
};

/** The supplied context belongs only to a live reply. Restored citations keep their saved snapshot. */
export function ProjectChatInfo({ reply, previous, active, onOpenCard, onOpenSession, onOpenIdea, onOpenNote }: Props) {
  const language = useUiLanguage();
  const t = projectChatText[language];
  const locale = languageLocale(language);
  const kinds = { task: t.task, conversation: t.agentRun, commit: t.commit, code: t.code, idea: t.idea, decision: t.decision };
  const overviews = { board: t.boardOverview, ideas: t.ideasOverview, agents: t.agentsOverview, history: t.historyOverview, calendar: t.calendarOverview };
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const id = useId();
  const [shown, setShown] = useState(false);
  const open = active && shown;
  const sources = reply?.sources ?? previous?.sources ?? [];
  const overview = (reply ?? previous)?.overview ?? [], count = sources.length + overview.length;
  const indexedAt = reply?.index.indexedAt ?? previous?.indexedAt;
  const warning = reply?.index.warning && memoryText.message(language, reply.index.warning);
  const label = reply || previous ? t.lastSources : t.chatInfo;
  function dismiss() {
    setShown(false);
    button.current?.focus({ preventScroll: true });
  }
  useEffect(() => { if (!active) setShown(false); }, [active]);
  useEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });
    function outside(event: Event) {
      if (event.target instanceof Node && !panel.current?.contains(event.target) &&
          !button.current?.contains(event.target)) setShown(false);
    }
    function key(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    }
    document.addEventListener('focusin', outside);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('focusin', outside);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [open]);
  return <>
    <button className="project-chat-info" ref={button} type="button" aria-controls={id} aria-expanded={open}
      aria-label={label} title={label} onClick={() => setShown(value => !value)}>
      <Info size={17} aria-hidden="true" />
      {warning && <span className="chat-source-warning" title={warning} />}
    </button>
    <aside ref={panel} id={id} tabIndex={-1} aria-label={label} hidden={!open}
      className="project-chat-evidence project-chat-sources">
      <div className="project-chat-evidence-head">
        <h3>{label}{count > 0 && <span> · {count}</span>}</h3>
        <button type="button" aria-label={t.closeInfo} onClick={dismiss}><X size={16} aria-hidden="true" /></button>
      </div>
      <p className="project-chat-muted">{t.privateHint}</p>
      <details className="project-chat-disclosure">
        <summary>{t.disclosure}</summary>
        <small className="project-chat-idea-disclosure">{t.disclosureText}{language === 'zh-CN' ? '' : ' '}{settingNote(language)}</small>
      </details>
      {open && (reply || previous) && <>
        <p className="project-chat-muted">
          {!count ? t.noSources : [indexedAt && t.sourcesFrom + ' ' + new Date(indexedAt).toLocaleString(locale),
            previous?.restored && !reply && t.restored].filter(Boolean).join(' · ')}
        </p>
        {reply?.supplied && <ProjectChatContext language={language} supplied={reply.supplied}
          cited={reply.sources} kinds={kinds} />}
        {warning && <p className="project-chat-warning">{warning}</p>}
        {count > 0 && <ol>{overview.map(id => <li key={id}><strong>{overviews[id]}</strong></li>)}{sources.map(hit => {
          const jump = hit.kind === 'task' && hit.cardId && onOpenCard ? () => onOpenCard(hit.cardId!)
            : hit.kind === 'conversation' && hit.sessionId && onOpenSession ? () => onOpenSession(hit.sessionId!)
            : hit.kind === 'idea' && onOpenIdea ? () => onOpenIdea(hit.sourceId)
            : hit.kind === 'decision' && onOpenNote ? () => onOpenNote(hit.sourceId) : null;
          return <li key={hit.kind + ':' + hit.sourceId}>
            <span>{kinds[hit.kind]} · {new Date(hit.updatedAt).toLocaleDateString(locale)}{hit.gitRef ? ' · ' + hit.gitRef.slice(0, 8) : ''}</span>
            <strong>{hit.title}</strong><p>{hit.snippet}</p>
            <code className="project-chat-source-id">{hit.kind}:{hit.sourceId}</code>
            {jump && <button type="button" className="text-button" onClick={() => { dismiss(); jump(); }}>
              {t.openSource} <ArrowUpRight size={14} aria-hidden="true" />
            </button>}
          </li>;
        })}</ol>}
      </>}
    </aside>
  </>;
}
