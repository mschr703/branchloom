import type { ProjectSnapshot } from '../../shared/types';
import type { LanguagePreference } from '../language';
import './card-reference.css';

const text = {
  confirmed: { de: 'Diesen Stand hat eine Person nach dem Kartentext bestätigt.', en: 'A person confirmed this state from the card text.', fr: 'Une personne a confirmé cet état d’après le texte de la carte.',
    'zh-CN': '此状态由成员根据卡片文字确认。', ru: 'Это состояние подтвердил человек по тексту карточки.' },
  limits: { de: 'Kein Agentenlauf und keine Prüfung durch Branchloom.', en: 'Not an agent run and not checked by Branchloom.', fr: 'Ni exécution d’agent ni vérification par Branchloom.',
    'zh-CN': '并非智能体运行结果，也未经 Branchloom 检查。', ru: 'Это не запуск агента и не проверка в Branchloom.' },
};

/** Shown on the opened card as long as it stands where the person confirmed it. */
export function CardStateSource({ cardId, sources, language }: { cardId: string; sources: ProjectSnapshot['stateSources']; language: LanguagePreference }) {
  const source = sources?.[cardId];
  if (!source) return null;
  return <div className="card-reference-notice" role="note">
    <span>{text.confirmed[language]} <q>{source.passage}</q> {text.limits[language]}</span>
  </div>;
}
