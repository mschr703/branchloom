import { Bot } from 'lucide-react';
import { useRef } from 'react';
import { boardCount } from '../board-language';
import { boardSizeText } from '../board-size-language';
import type { LanguagePreference } from '../language';
import { BoardTools } from './BoardTools';
import './board-status-menu.css';

/** Stands in for the bars a person has hidden. Everything they offered stays one click away. */
export function BoardStatusMenu({ language, runs, decisions, showRuns, unit = 'agents' }: {
  language: LanguagePreference; unit?: 'agents' | 'reported';
  runs: { id: string; label: string; open: () => void }[];
  decisions?: { label: string; count: number; open: () => void } | null;
  showRuns?: () => void;
}) {
  const t = boardSizeText(language);
  const menu = useRef<HTMLDivElement>(null);
  if (!runs.length && !decisions && !showRuns) return null;
  const active = runs.length ? boardCount(language, unit, runs.length) : '';
  const parts = [active, decisions?.label].filter(Boolean);
  const entry = (key: string, label: string, open: () => void) => <button key={key} type="button" className="secondary-button" onClick={() => {
    menu.current!.closest('details')!.open = false;
    open();
  }}>{label}</button>;
  return <BoardTools language={language} status={<>
    {runs.length ? <i className="board-status-live" aria-hidden /> : <Bot size={16} aria-hidden />}
    <span className={parts.length ? 'board-status-full' : 'sr-only'}>{parts.join(' · ') || t('status')}</span>
    {parts.length > 0 && <span className="board-status-short" aria-hidden>{runs.length + (decisions?.count ?? 0)}</span>}</>} statusLabel={t('status')}>
    <div ref={menu} className="board-status-entries">
      {runs.map(run => entry(run.id, run.label, run.open))}
      {decisions && entry('decisions', decisions.label, decisions.open)}
      {showRuns && entry('runs', t('showRuns'), showRuns)}
    </div>
  </BoardTools>;
}
