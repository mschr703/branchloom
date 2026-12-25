import { languageLocale, type LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';

export const returnReportText = phraseBook({
  'Neu seit {0}': ['New since {0}', 'Nouveau depuis {0}', '{0} 之后的新动态', 'Новое с прошлого раза ({0})'],
  '{0} Uhr': ['{0}', '{0}', '{0}', '{0}'],
  'Fertig': ['Finished', 'Terminé', '已完成', 'Готово'],
  'Hängt': ['Stuck', 'Bloqué', '卡住了', 'Застряло'],
  'Wartet auf dich': ['Waiting for you', 'En attente de toi', '等你处理', 'Ждёт тебя'],
  'Fertig, wartet auf deinen Blick': ['Finished, waiting for you to take a look', 'Terminé, à regarder', '已完成，等你查看', 'Готово, осталось посмотреть'],
  'Alle Ergebnisse ansehen': ['See all results', 'Voir tous les résultats', '查看全部结果', 'Посмотреть все результаты'],
  'Bericht nach der Pause': ['Report after the break', 'Bilan après la pause', '离开后的简报', 'Отчёт после перерыва'],
  'Schließen': ['Close', 'Fermer', '关闭', 'Закрыть'],
});

/** When the person was here last, the way people say it. */
export function sinceText(language: LanguagePreference, since: number, now: number): string {
  const t = returnReportText.speak(language), locale = languageLocale(language), then = new Date(since), today = new Date(now);
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000, back = day(today) - day(then);
  const name = back < 2 ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-back, 'day')
    : then.toLocaleDateString(locale, back < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'long' });
  return t('Neu seit {0}', `${name}${language === 'zh-CN' ? ' ' : ', '}${t('{0} Uhr', then.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }))}`);
}
