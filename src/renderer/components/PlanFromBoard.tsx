import { ListTree, MessageCircle } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';
import { accountText } from './account-language';
import { taskText } from './idea-task-language';
import './plan-from-board.css';

export const boardPlanning = phraseBook({
  'Was möchtest du bauen?': ['What do you want to build?', 'Que voulez-vous créer ?', '你想构建什么？', 'Что вы хотите создать?'],
  'Im Chat besprechen': ['Discuss in chat', 'En discuter dans le chat', '在聊天中讨论', 'Обсудить в чате'],
  'Im Team besprechen': ['Discuss with the team', 'En discuter en équipe', '与团队讨论', 'Обсудить с командой'],
  'Ich möchte folgendes Projekt planen: ': ['I want to plan this project: ', 'Je veux planifier ce projet : ', '我想规划这个项目：', 'Я хочу спланировать проект: '],
});

export interface BoardPlan {
  openDraft?: () => void;
  /** Tasks in the draft that `openDraft` goes on with. */
  waiting?: number;
  discuss: (message: string) => void;
}

export function PlanFromBoard({ language, openDraft, waiting, discuss, team }: BoardPlan & { language: LanguagePreference; team?: boolean }) {
  const t = boardPlanning.speak(language), plan = taskText(language), goesOn = !!openDraft && !!waiting;
  return <div className="board-first-plan">
    <strong>{goesOn ? plan('draftWaiting').replace('{count}', String(waiting)) : t('Was möchtest du bauen?')}</strong>
    {openDraft && <button className="primary-button small" type="button" aria-haspopup="dialog" onClick={openDraft}>
      <ListTree size={16} aria-hidden />{goesOn ? accountText(language)('openDraft') : plan('plan')}
    </button>}
    <button className={openDraft ? 'text-button' : 'secondary-button small'} type="button"
      onClick={() => discuss(t('Ich möchte folgendes Projekt planen: '))}>
      <MessageCircle size={15} aria-hidden />{team ? t('Im Team besprechen') : t('Im Chat besprechen')}
    </button>
  </div>;
}
