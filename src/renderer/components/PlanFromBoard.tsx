import { MessageCircle } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';
import './plan-from-board.css';

export const boardPlanning = phraseBook({
  'Mit dem Manager planen': ['Plan with the manager', 'Planifier avec le manager', '与项目经理一起规划', 'Планировать с менеджером'],
  'Was möchtest du bauen?': ['What do you want to build?', 'Que voulez-vous créer ?', '你想构建什么？', 'Что вы хотите создать?'],
  'Ich möchte folgendes Projekt planen: ': ['I want to plan this project: ', 'Je veux planifier ce projet : ', '我想规划这个项目：', 'Я хочу спланировать проект: '],
});

export function PlanFromBoard({ language, onPlan }: { language: LanguagePreference; onPlan: (text: string) => void }) {
  const t = boardPlanning.speak(language);
  return <div className="board-first-plan">
    <strong>{t('Was möchtest du bauen?')}</strong>
    <button className="secondary-button small" type="button" onClick={() => onPlan(t('Ich möchte folgendes Projekt planen: '))}>
      <MessageCircle size={15} aria-hidden="true" />{t('Mit dem Manager planen')}
    </button>
  </div>;
}
