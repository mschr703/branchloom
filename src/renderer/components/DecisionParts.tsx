import { createContext, useCallback, useContext, useId, useLayoutEffect, useState, type ReactNode } from 'react';
import type { LanguagePreference } from '../language';
import { useUiLanguage } from '../ui-language';
import { decisionCopy } from './decision-language';

const text: Record<LanguagePreference, { title: string; project: string; all: string }> = {
  de: { title: 'Nichts zu entscheiden', project: 'Fragen von Agenten, Prüfungen und Freigaben erscheinen hier.', all: 'Auch in den anderen Projekten ist nichts offen.' },
  en: { title: 'Nothing to decide', project: 'Questions from agents, reviews, and approvals appear here.', all: 'Nothing is open in the other projects either.' },
  fr: { title: 'Rien à décider', project: 'Les questions des agents, les vérifications et les approbations apparaissent ici.', all: 'Rien n’est en attente dans les autres projets non plus.' },
  'zh-CN': { title: '没有待决事项', project: '智能体的提问、检查和审批会显示在这里。', all: '其他项目中也没有待处理的事项。' },
  ru: { title: 'Решать пока нечего', project: 'Здесь появятся вопросы агентов, проверки и согласования.', all: 'В других проектах тоже ничего не ждёт.' },
};

/** `open` also stands for a part that failed, as a person has to see that. */
export type DecisionState = 'open' | 'loading' | 'quiet';
const Report = createContext<((part: string, state: DecisionState | null) => void) | null>(null);

/** Tells the page whether this part has something open. Returns true where the page speaks for a part that has not,
 * so the part leaves out its heading and its "nothing here". */
export function useDecisionPart(state: DecisionState): boolean {
  const report = useContext(Report), part = useId();
  useLayoutEffect(() => { report?.(part, state); }, [report, part, state]);
  useLayoutEffect(() => () => report?.(part, null), [report, part]);
  return report !== null && state !== 'open';
}

/** Several parts of one page. Only when none has anything open, the page says so, once and in one place.
 * Inside another one it leaves that to the outer one. */
export function DecisionParts({ own = 'quiet', scope = 'project', heading, children }: {
  /** What the page itself shows. */ own?: DecisionState; scope?: 'project' | 'all';
  /** Told whether an outer page speaks for these parts right now, and whether there is one at all. */ heading?: (spokenFor: boolean, inside: boolean) => ReactNode; children: ReactNode;
}) {
  const language = useUiLanguage();
  const [parts, setParts] = useState<Record<string, DecisionState>>({});
  const report = useCallback((part: string, state: DecisionState | null) => setParts(old => {
    // A part that only looks again keeps what it said, so the page does not flicker every few seconds.
    if (old[part] === state || state === 'loading' && old[part] || !state && !old[part]) return old;
    const { [part]: _, ...others } = old;
    return state ? { ...others, [part]: state } : others;
  }), []);
  const states = [own, ...Object.values(parts)];
  const state = states.includes('open') ? 'open' : states.includes('loading') ? 'loading' : 'quiet';
  const inside = useContext(Report) !== null;
  const spokenFor = useDecisionPart(state);
  return <Report.Provider value={report}>
    {heading?.(spokenFor, inside)}
    {!inside && state === 'loading' && <p className="decision-wait" role="status">{decisionCopy[language].loadingDecisions}</p>}
    {!inside && state === 'quiet' && <div className="decision-quiet" role="status">
      <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true"><circle cx="20" cy="20" r="19" /><path d="M12.5 20.5l5.2 5.2 10-11" pathLength={1} /></svg>
      <div><strong>{text[language].title}</strong><p>{text[language][scope]}</p></div>
    </div>}
    {children}
  </Report.Provider>;
}
