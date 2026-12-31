import { russianCountForm, type LanguagePreference } from '../language';
import type { PictureSource } from '../../shared/result-pictures';
import type { DayGroup, ResultPeriod } from '../result-day';
import type { ResultStage } from '../result-review';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const periods: Record<ResultPeriod, ReturnType<typeof line>> = {
  away: line('Seit dem letzten Mal', 'Since last time', 'Depuis la dernière fois', '上次之后', 'С прошлого раза'),
  today: line('Heute', 'Today', 'Aujourd’hui', '今天', 'Сегодня'),
  yesterday: line('Gestern', 'Yesterday', 'Hier', '昨天', 'Вчера'),
  week: line('Diese Woche', 'This week', 'Cette semaine', '本周', 'На этой неделе'),
  all: line('Auch ältere', 'Older too', 'Et avant', '包括更早', 'И раньше'),
};
const finished: Record<ResultPeriod, ReturnType<typeof line>> = {
  away: line('Seitdem fertig', 'Finished since then', 'Terminé depuis', '此后完成', 'Готово с тех пор'),
  today: line('Heute fertig', 'Finished today', 'Terminé aujourd’hui', '今天完成', 'Готово сегодня'),
  yesterday: line('Gestern fertig', 'Finished yesterday', 'Terminé hier', '昨天完成', 'Готово вчера'),
  week: line('Diese Woche fertig', 'Finished this week', 'Terminé cette semaine', '本周完成', 'Готово на этой неделе'),
  all: line('Fertig', 'Finished', 'Terminé', '已完成', 'Готово'),
};
const sections: Record<Exclude<DayGroup, 'done'>, ReturnType<typeof line>> = {
  needs: line('Braucht dich', 'Needs you', 'À vous de jouer', '需要你', 'Ждёт вас'),
  others: line('Hängt bei anderen', 'Stuck with others', 'Bloqué chez les autres', '卡在其他成员处', 'Застряло у других'),
  running: line('Läuft gerade', 'Running now', 'En cours', '正在进行', 'Сейчас в работе'),
};

const labels = {
  look: line('Zeitraum', 'Period', 'Période', '时间范围', 'Период'),
  numbers: line('Nur diese Karten zeigen', 'Show only these cards', 'Afficher seulement ces cartes', '仅显示这些卡片', 'Показать только эти карточки'),
  person: line('Person', 'Person', 'Personne', '成员', 'Участник'),
  you: line('Du', 'You', 'Vous', '你', 'Вы'),
  news: line('Neu', 'New', 'Nouveau', '新增', 'Новое'),
  open: line('Noch offen', 'Still open', 'Reste à faire', '尚未完成', 'Ещё не готово'),
  according: line('laut {0}', 'according to {0}', 'selon {0}', '据 {0}', 'по словам: {0}'),
  adopt: line('Übernehmen', 'Adopt', 'Intégrer', '集成', 'Перенести'),
  refused: line('Nicht übernommen', 'Not adopted', 'Non intégré', '未集成', 'Не перенесено'),
  view: line('Ansehen', 'Take a look', 'Regarder', '查看', 'Посмотреть'),
  revise: line('Ändern lassen', 'Request a change', 'Demander une modification', '请求修改', 'Запросить изменение'),
  message: line('Dem Agenten schreiben', 'Message the agent', 'Écrire à l’agent', '给智能体发消息', 'Написать агенту'),
  answer: line('Antworten', 'Answer', 'Répondre', '回答', 'Ответить'),
  openCard: line('Karte öffnen', 'Open card', 'Ouvrir la carte', '打开卡片', 'Открыть карточку'),
  asks: line('{0} fragt dich', '{0} is asking you', '{0} vous pose une question', '{0} 在问你', '{0} спрашивает вас'),
  asksTeam: line('Wartet auf eine Antwort im Team-Chat', 'Waiting for an answer in the team chat', 'Attend une réponse dans le chat d’équipe', '等待在团队聊天中回答', 'Ждёт ответа в чате команды'),
  works: line('{0} arbeitet daran seit {1}', '{0} has been working on it for {1}', '{0} y travaille depuis {1}', '{0} 已处理 {1}', '{0} работает над этим уже {1}'),
  back: line('Zurück', 'Back', 'Retour', '返回', 'Назад'),
  list: line('Alle Karten als Liste', 'All cards as a list', 'Toutes les cartes en liste', '以列表显示全部卡片', 'Все карточки списком'),
  more: line('{0} weitere zeigen', 'Show {0} more', 'En afficher {0} de plus', '再显示 {0} 项', 'Показать ещё {0}'),
  details: line('Details', 'Details', 'Détails', '详情', 'Подробности'),
  before: line('Vorher', 'Before', 'Avant', '之前', 'До'),
  after: line('Nachher', 'After', 'Après', '之后', 'После'),
  compared: line('Vorher und nachher', 'Before and after', 'Avant et après', '前后对比', 'До и после'),
  now: line('So sieht es jetzt aus', 'How it looks now', 'À quoi cela ressemble maintenant', '现在的样子', 'Как это выглядит теперь'),
  enlarge: line('Bild vergrößern', 'Enlarge picture', 'Agrandir l’image', '放大图片', 'Увеличить изображение'),
  shrink: line('Bild verkleinern', 'Shrink picture', 'Réduire l’image', '缩小图片', 'Уменьшить изображение'),
  smaller: line('Wieder klein zeigen', 'Show small again', 'Réafficher en petit', '恢复小图', 'Снова показать маленькими'),
  testRuns: line('Test läuft', 'Test running', 'Test en cours', '测试进行中', 'Тест выполняется'),
  cardTestRuns: line('Kartentest läuft', 'Card test running', 'Test de la carte en cours', '卡片测试进行中', 'Идёт тест карточки'),
  cardTestPassed: line('Aktueller Kartentest bestanden', 'Current card test passed', 'Test de la carte actuelle réussi', '当前卡片测试通过', 'Тест текущей версии карточки пройден'),
  cardTestFailed: line('Aktueller Kartentest fehlgeschlagen', 'Current card test failed', 'Échec du test de la carte actuelle', '当前卡片测试失败', 'Тест текущей версии карточки не пройден'),
  runVersionUnknown: line('Stand bei Laufende unbestätigt.', 'Version at the end of the run unconfirmed.', 'Version en fin d’exécution non confirmée.', '尚未确认运行结束时的版本。', 'Версия на момент завершения запуска не подтверждена.'),
  testPassed: line('Test bestanden', 'Test passed', 'Test réussi', '测试通过', 'Тест пройден'),
  testFailed: line('Test nicht bestanden', 'Test failed', 'Test échoué', '测试未通过', 'Тест не пройден'),
  earlierPass: line('Früherer Test bestanden. Aktuellen Stand erneut prüfen.', 'Earlier test passed. Check the current version again.', 'Le test précédent a réussi. Retester la version actuelle.', '上次测试通过。请重新测试当前版本。', 'Предыдущий тест пройден. Проверьте текущую версию заново.'),
  earlierFailure: line('Früherer Test fehlgeschlagen. Aktuellen Stand erneut prüfen.', 'Earlier test failed. Check the current version again.', 'Le test précédent a échoué. Retester la version actuelle.', '上次测试失败。请重新测试当前版本。', 'Предыдущий тест не пройден. Проверьте текущую версию заново.'),
  looked: line('Browserbericht vorhanden', 'Browser report available', 'Rapport du navigateur disponible', '有浏览器报告', 'Есть отчёт браузера'),
  runMessage: line('Meldung', 'Report', 'Compte rendu', '报告', 'Сообщение'),
  change: line('Änderung', 'Change', 'Modification', '变更', 'Изменение'),
  functionCheck: line('Funktionstest', 'Functional test', 'Test fonctionnel', '功能测试', 'Проверка работы'),
  preview: line('Vorschau', 'Preview', 'Aperçu', '预览', 'Просмотр'),
  acceptance: line('Abnahme', 'Acceptance', 'Validation', '验收', 'Приёмка'),
  review: line('Unabhängige Prüfung', 'Independent review', 'Revue indépendante', '独立审查', 'Независимая проверка'),
  reviewReleased: line('Von {0} geprüft und freigegeben', 'Reviewed and released by {0}', 'Relu et validé par {0}', '{0} 已审查并放行', 'Проверено и одобрено: {0}'),
  reviewRefused: line('Von {0} geprüft, aber nicht freigegeben', 'Reviewed by {0}, but not released', 'Relu par {0}, mais non validé', '{0} 已审查，但未放行', 'Проверено, но не одобрено: {0}'),
  reviewOpen: line('Prüfung durch {0} ohne Ergebnis', 'The review by {0} ended without an answer', 'Revue par {0} sans résultat', '{0} 的审查没有结果', 'Проверка без результата: {0}'),
  noRecord: line('Nicht erfasst', 'Not recorded', 'Aucune trace', '未记录', 'Нет записи'),
  noChange: line('Keine Datei geändert', 'No file changed', 'Aucun fichier modifié', '未更改文件', 'Файлы не изменены'),
  mixedChanges: line('Weitere Arbeit enthalten', 'Includes other work', 'Autres travaux inclus', '包含其他工作', 'Включены и другие изменения'),
  earlierChanges: line('aus einem früheren Lauf, der letzte hat daran nichts geändert', 'from an earlier run, the last one left them as they were', 'd’une exécution précédente, la dernière n’y a rien changé', '来自更早的一次运行，最近一次没有再改动', 'из более раннего запуска, последний их не менял'),
  retest: line('Stand geändert. Erneut prüfen.', 'Work changed. Check again.', 'Version modifiée. Relancer le test.', '版本已变更，请重新测试。', 'Версия изменилась. Повторите проверку.'),
  uncertainTest: line('Stand unklar. Erneut prüfen.', 'Version unknown. Check again.', 'Version inconnue. Relancer le test.', '版本不明，请重新测试。', 'Версия неизвестна. Повторите проверку.'),
  noTest: line('Kein Test erfasst', 'No test recorded', 'Aucun test enregistré', '未记录测试', 'Нет записи о тесте'),
  unavailable: line('Keine Angabe verfügbar', 'Information unavailable', 'Information indisponible', '暂无信息', 'Нет сведений'),
  captured: line('Bild aus diesem Lauf', 'Picture from this run', 'Image de cette exécution', '本次运行的图片', 'Снимок этого запуска'),
  unboundPicture: line('Bild vorhanden. Stand unbestätigt.', 'Picture available. Version unconfirmed.', 'Image disponible. Version non confirmée.', '有图片，版本尚未确认。', 'Снимок есть. Версия не подтверждена.'),
  reviewedChange: line('Änderung von einer Person geprüft. Ausprobieren offen.', 'A person reviewed the change. Hands-on testing is unconfirmed.', 'Modification relue par une personne. Essai à confirmer.', '有人审核了变更，尚未确认试用。', 'Изменение проверено человеком. Опробование не подтверждено.'),
  earlierReview: line('Eine Person hat die Änderung damals geprüft. Die aktuelle Fassung braucht eine neue Prüfung.', 'A person reviewed the change at the time. The current version needs another review.', 'Une personne a relu la modification à l’époque. La version actuelle doit être revue.', '当时有人审核了变更。请重新审核当前版本。', 'Тогда изменение проверил человек. Текущую версию нужно проверить заново.'),
  noAcceptance: line('Keine persönliche Abnahme erfasst', 'No human acceptance recorded', 'Aucune validation humaine enregistrée', '未记录人工验收', 'Приёмка человеком не зафиксирована'),
  use: line('Für den nächsten Agenten', 'For the next agent', 'Pour le prochain agent', '供下一个智能体参考', 'Для следующего агента'),
  checked: line('Geprüft, laut Agent', 'Checked, according to the agent', 'Vérifié, selon l’agent', '已检查（智能体自述）', 'Проверено, по словам агента'),
} satisfies Record<string, ReturnType<typeof line>>;

/** Whoever looks at a picture should know who took it. */
const sources: Record<PictureSource, ReturnType<typeof line>> = {
  page: line('Prüfung im Browser', 'Check in the browser', 'Contrôle dans le navigateur', '浏览器检查', 'Проверка в браузере'),
  studio: line('Vom Agenten in Roblox Studio', 'By the agent in Roblox Studio', 'Par l’agent dans Roblox Studio', '智能体在 Roblox Studio 中截取', 'Агент, в Roblox Studio'),
  agent: line('Vom Agenten aufgenommen', 'Taken by the agent', 'Prise par l’agent', '由智能体截取', 'Снято агентом'),
  person: line('Von dir beim Testen', 'By you while testing', 'Par vous pendant un test', '你在测试时截取', 'Вами при проверке'),
};
export const pictureSource = (source: PictureSource, language: LanguagePreference) => sources[source][language];

/** What a waiting card is waiting for. The words follow from the record, not from the agent. */
const reasons: Partial<Record<ResultStage, ReturnType<typeof line>>> = {
  review: line('Fertig gebaut, noch nicht im Projekt', 'Built, not in the project yet', 'Prêt, pas encore dans le projet', '已做好，尚未加入项目', 'Сделано, но ещё не в проекте'),
  queued: line('Zum Übernehmen vorgemerkt', 'In line to be adopted', 'En attente d’intégration', '等待集成', 'Ожидает переноса'),
  ready: line('Geprüft, bereit zum Übernehmen', 'Checked and ready to adopt', 'Vérifié, prêt à intégrer', '已检查，可以集成', 'Проверено, можно переносить'),
  blocked: line('Übernehmen ging noch nicht', 'Could not be adopted yet', 'Pas encore intégrable', '暂时无法集成', 'Пока не удалось перенести'),
  checkFailed: line('Die Prüfung im Browser hat Fehler gefunden', 'The check in the browser found errors', 'Le contrôle dans le navigateur a trouvé des erreurs', '浏览器检查发现错误', 'Проверка в браузере нашла ошибки'),
  failed: line('Der Agent ist abgebrochen, bevor er fertig war', 'The agent broke off before it was done', 'L’agent s’est interrompu avant la fin', '智能体在完成前中断', 'Агент прервался, не закончив'),
  stopped: line('Gestoppt, bevor es fertig war', 'Stopped before it was done', 'Arrêté avant la fin', '在完成前已停止', 'Остановлено до завершения'),
  unchanged: line('Der Agent ist fertig, hat aber nichts geändert', 'The agent finished but changed nothing', 'L’agent a terminé sans rien modifier', '智能体已结束，但未做任何更改', 'Агент закончил, но ничего не изменил'),
  integrating: line('Wird gerade übernommen', 'Being adopted right now', 'Intégration en cours', '正在集成', 'Переносится'),
  adopted: line('Übernommen', 'Adopted', 'Intégré', '已集成', 'Перенесено'),
  closed: line('Erledigt', 'Done', 'Terminé', '已完成', 'Готово'),
  local: line('Fertig, direkt im Projekt', 'Finished right in the project', 'Terminé directement dans le projet', '已直接在项目中完成', 'Готово, сразу в проекте'),
  game: line('Fertig, direkt im Spiel', 'Finished right in the game', 'Terminé directement dans le jeu', '已直接在游戏中完成', 'Готово, сразу в игре'),
  ended: line('Fertig', 'Finished', 'Terminé', '已完成', 'Готово'),
};

export type DayTextKey = keyof typeof labels;
export const resultDayText = (language: LanguagePreference) => (key: DayTextKey, ...values: string[]) =>
  labels[key][language].replace(/\{(\d)\}/g, (_, index: string) => values[Number(index)] ?? '');
export const periodText = (period: ResultPeriod, language: LanguagePreference) => periods[period][language];
export const sectionText = (group: DayGroup, period: ResultPeriod, language: LanguagePreference) => (group === 'done' ? finished[period] : sections[group])[language];
export const reasonText = (stage: ResultStage, language: LanguagePreference) => reasons[stage]![language];

type Day = Exclude<ResultPeriod, 'all'>;
const done: Record<LanguagePreference, (n: number, period: Day) => string> = {
  de: (n, period) => {
    const when = { away: 'Seit dem letzten Mal', today: 'Heute', yesterday: 'Gestern', week: 'Diese Woche' }[period];
    return n ? `${when} ${n === 1 ? 'ist 1 Karte' : `sind ${n} Karten`} fertig geworden.` : `${when} ist ${period === 'yesterday' ? 'nichts' : 'noch nichts'} fertig geworden.`;
  },
  en: (n, period) => {
    const when = { away: 'since last time', today: 'today', yesterday: 'yesterday', week: 'this week' }[period];
    const verb = period === 'yesterday' ? n === 1 ? 'was' : 'were' : n === 1 ? 'has been' : 'have been';
    return n ? `${n} ${n === 1 ? 'card' : 'cards'} ${verb} finished ${when}.` : period === 'yesterday' ? 'Nothing was finished yesterday.' : `Nothing has been finished ${when}.`;
  },
  fr: (n, period) => {
    const when = { away: 'Depuis la dernière fois', today: 'Aujourd’hui', yesterday: 'Hier', week: 'Cette semaine' }[period];
    return n ? `${when}, ${n === 1 ? '1 carte a été terminée' : `${n} cartes ont été terminées`}.` : `${when}, rien n’a ${period === 'yesterday' ? '' : 'encore '}été terminé.`;
  },
  'zh-CN': (n, period) => {
    const when = { away: '上次之后', today: '今天', yesterday: '昨天', week: '本周' }[period];
    return n ? `${when}完成了 ${n} 张卡片。` : `${when}${period === 'yesterday' ? '没有' : '还没有'}完成任何卡片。`;
  },
  ru: (n, period) => {
    const when = { away: 'С прошлого раза', today: 'Сегодня', yesterday: 'Вчера', week: 'На этой неделе' }[period];
    return n ? `${when} ${russianCountForm(n, 'завершена', 'завершены', 'завершено')} ${n} ${russianCountForm(n, 'карточка', 'карточки', 'карточек')}.`
      : `${when} ${period === 'yesterday' ? 'ничего не завершено' : 'пока ничего не завершено'}.`;
  },
};
/** The page only knows the latest runs of a project, so without a period it counts what it shows and claims no total. */
const listed: Record<LanguagePreference, (n: number) => string> = {
  de: n => n ? `Hier ${n === 1 ? 'steht 1 fertige Karte' : `stehen ${n} fertige Karten`}.` : 'Hier steht noch keine fertige Karte.',
  en: n => n ? `${n} finished ${n === 1 ? 'card is' : 'cards are'} listed here.` : 'No finished card is listed here yet.',
  fr: n => n ? `${n} ${n === 1 ? 'carte terminée figure' : 'cartes terminées figurent'} ici.` : 'Aucune carte terminée ne figure encore ici.',
  'zh-CN': n => n ? `这里列出了 ${n} 张已完成的卡片。` : '这里还没有已完成的卡片。',
  ru: n => n ? `Здесь ${n} ${russianCountForm(n, 'готовая карточка', 'готовые карточки', 'готовых карточек')}.` : 'Здесь пока нет готовых карточек.',
};
const waiting: Record<LanguagePreference, (n: number) => string> = {
  de: n => n ? `${n} ${n === 1 ? 'braucht' : 'brauchen'} dich.` : 'Gerade braucht dich nichts.',
  en: n => n ? `${n} ${n === 1 ? 'needs' : 'need'} you.` : 'Nothing needs you right now.',
  fr: n => n ? `${n} ${n === 1 ? 'vous attend' : 'vous attendent'}.` : 'Rien ne vous attend pour le moment.',
  'zh-CN': n => n ? `${n} 张需要你处理。` : '目前没有需要你处理的事。',
  ru: n => n ? `${n} ${russianCountForm(n, 'ждёт', 'ждут', 'ждут')} вас.` : 'Сейчас вас ничего не ждёт.',
};
/** One sentence for the whole page. What waits is always about now, so a look back leaves it out. */
export const daySentence = (language: LanguagePreference, period: ResultPeriod, finishedCards: number, needs: number) =>
  period === 'all' ? listed[language](finishedCards) : done[language](finishedCards, period) + (period === 'today' || period === 'away' ? (language === 'zh-CN' ? '' : ' ') + waiting[language](needs) : '');
