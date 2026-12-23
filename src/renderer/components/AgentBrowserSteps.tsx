import { useEffect, useState } from 'react';
import type { AgentBrowserStepRecord } from '../../shared/agent-browser';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { agentBrowserCopy } from './agent-browser-language';

const DID = { open: 'didOpen', navigate: 'didNavigate', reload: 'didReload', click: 'didClick', type: 'didType' } as const;

/** What the agent of the newest run really did in its browser. Written down by the main process, not told by the agent. */
export function AgentBrowserSteps({ cardId }: { cardId: string }) {
  const language = useUiLanguage(), t = agentBrowserCopy(language);
  const [found, setFound] = useState<{ cardId: string; steps: AgentBrowserStepRecord[] } | null>(null);
  useEffect(() => {
    let live = true, timer: ReturnType<typeof setTimeout> | null = null;
    const load = () => { timer = null; void window.studio?.agentBrowserSteps?.(cardId).then(steps => { if (live) setFound({ cardId, steps }); }).catch(() => undefined); };
    load();
    const stop = window.studio?.onSessionEvent?.(event => { if (event.cardId === cardId) timer ??= setTimeout(load, 1500); });
    return () => { live = false; if (timer) clearTimeout(timer); stop?.(); };
  }, [cardId]);
  if (found?.cardId !== cardId || !found.steps.length) return null;
  const words = ({ action, name, typed, path, outcome }: AgentBrowserStepRecord) => [
    `${t(DID[action])}${name && ` ${t('quoted').replace('{0}', () => name)}`}${typed === null ? '' : `, ${t('characters').replace('{0}', String(typed))}`}`, path, outcome !== 'done' && t(outcome)].filter(Boolean).join(' · ');
  return <details className="card-dev-env-audit"><summary>{t('steps')} · {found.steps.length}</summary>
    <ol>{found.steps.map(step => <li key={step.id}><time dateTime={step.at}>{new Date(step.at).toLocaleTimeString(languageLocale(language))}</time> <span>{words(step)}</span></li>)}</ol></details>;
}
