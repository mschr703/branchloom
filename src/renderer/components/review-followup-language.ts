import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const copy = {
  ended: line('Review-Termin vorbei', 'Review time has passed', 'Créneau de revue terminé', '评审时段已结束', 'Время проверки истекло'),
  subject: line('Ergebnis festhalten', 'Record the outcome', 'Noter le résultat', '记录结果', 'Записать итог'),
  next: line('Was habt ihr entschieden? Haltet den nächsten Schritt im Kartengespräch fest.',
    'What did you decide? Record the next step in the card discussion.',
    'Quelle décision avez-vous prise ? Notez la suite dans la discussion de la carte.',
    '你们决定了什么？请在卡片讨论中记录下一步。', 'Что вы решили? Запишите следующий шаг в обсуждении карточки.'),
  discussion: line('Zum Kartengespräch', 'Open card discussion', 'Discussion de la carte', '打开卡片讨论', 'К обсуждению карточки'),
  calendar: line('Termin öffnen', 'Open event', 'Ouvrir l’événement', '打开日程', 'Открыть встречу'),
  dismiss: line('Erinnerung auf diesem Gerät erledigen', 'Dismiss reminder on this device',
    'Masquer le rappel sur cet appareil', '在本设备上关闭提醒', 'Убрать напоминание на этом устройстве'),
};
export const reviewText = (language: LanguagePreference) => (key: keyof typeof copy) => copy[key][language];
