import { ArrowUpRight } from 'lucide-react';
import type { OllamaPage } from '../../shared/ollama-page';
import type { OllamaProblem } from '../ollama-models';
import { useUiLanguage } from '../ui-language';
import { knowledgeText } from './local-knowledge-language';

/** Says what is missing for a local model and where it can be had. */
export function OllamaHint({ problem, search, onCheck }: { problem: OllamaProblem; onCheck: () => void; /** Comparing cards needs another kind of model than answering. */ search?: boolean }) {
  const t = knowledgeText(useUiLanguage());
  const page: OllamaPage | null = problem === 'offline' ? 'download' : problem === 'none' ? search ? 'searchModels' : 'models' : null;
  return <div className="ollama-hint">
    <p role="status">{t(problem === 'none' ? search ? 'noSearchModels' : 'noModels' : problem)}</p>
    {page && <button type="button" className="secondary-button small" onClick={() => void window.studio.openOllamaPage(page).catch(() => undefined)}>
      {t(problem === 'offline' ? 'getOllama' : 'getModels')} <ArrowUpRight size={14} aria-hidden /></button>}
    <button type="button" className="text-button" onClick={onCheck}>{t('check')}</button>
  </div>;
}
