import type { NoticeSound } from '../../shared/event-notices';
import type { LanguagePreference } from '../language';

interface Copy {
  heading: string; event: string; notice: string; sound: string;
  sounds: Record<NoticeSound, string>;
  volume: string; listen: string; quiet: string; from: string; until: string;
  quietNow(until: string): string;
  silent: string; hint: string; failed: string; saveError: string;
  list: string; more: string; markRead: string;
}

export const eventNoticeCopy: Record<LanguagePreference, Copy> = {
  de: { heading: 'Hinweise und Töne bei Ereignissen', event: 'Ereignis', notice: 'Hinweis', sound: 'Ton',
    sounds: { off: 'Kein Ton', bell: 'Glocke', drop: 'Tropfen', chord: 'Dreiklang' },
    volume: 'Lautstärke', listen: 'Ton anhören', quiet: 'Ruhezeit ohne Hinweise und Töne', from: 'Von', until: 'Bis',
    quietNow: (until) => `Die Ruhezeit läuft gerade bis ${until} Uhr.`,
    silent: '„Ohne neue Ausgabe“ heißt: Ein laufender Agent hat 10 Minuten nichts mehr ausgegeben.',
    hint: 'Hinweise erscheinen außerhalb von Branchloom und nennen nur die Art des Ereignisses. Ist Branchloom im Vordergrund, spielt nur der Ton. Beides gilt für Agenten auf diesem Gerät.',
    failed: 'Der letzte Hinweis konnte nicht angezeigt werden. Prüfe die Benachrichtigungen in den Systemeinstellungen.',
    saveError: 'Die Auswahl wurde nicht gespeichert. Bitte versuche es noch einmal.',
    list: 'Neue Ereignisse', more: 'Weitere Ereignisse warten.', markRead: 'Als gelesen markieren' },
  en: { heading: 'Notifications and sounds for events', event: 'Event', notice: 'Notification', sound: 'Sound',
    sounds: { off: 'No sound', bell: 'Bell', drop: 'Drop', chord: 'Chord' },
    volume: 'Volume', listen: 'Play sound', quiet: 'Quiet hours without notifications and sounds', from: 'From', until: 'Until',
    quietNow: (until) => `Quiet hours apply right now, until ${until}.`,
    silent: '“Without new output” means that a running agent has printed nothing for 10 minutes.',
    hint: 'Notifications appear outside Branchloom and only name the kind of event. While Branchloom is in front, only the sound plays. Both cover agents on this device.',
    failed: 'The last notification could not be shown. Check the notifications in your system settings.',
    saveError: 'Your choice was not saved. Please try again.',
    list: 'New events', more: 'More events are waiting.', markRead: 'Mark as read' },
  fr: { heading: 'Notifications et sons par événement', event: 'Événement', notice: 'Notification', sound: 'Son',
    sounds: { off: 'Aucun son', bell: 'Cloche', drop: 'Goutte', chord: 'Accord' },
    volume: 'Volume', listen: 'Écouter le son', quiet: 'Heures calmes sans notification ni son', from: 'De', until: 'À',
    quietNow: (until) => `Les heures calmes sont en cours jusqu’à ${until}.`,
    silent: '« Sans nouvelle sortie » signifie qu’un agent en cours n’a rien affiché depuis 10 minutes.',
    hint: 'Les notifications apparaissent hors de Branchloom et n’indiquent que le type d’événement. Quand Branchloom est au premier plan, seul le son est joué. Cela concerne les agents de cet appareil.',
    failed: 'La dernière notification n’a pas pu être affichée. Vérifiez les notifications dans les réglages du système.',
    saveError: 'Votre choix n’a pas été enregistré. Veuillez réessayer.',
    list: 'Nouveaux événements', more: 'D’autres événements attendent.', markRead: 'Marquer comme lu' },
  'zh-CN': { heading: '事件通知和提示音', event: '事件', notice: '通知', sound: '提示音',
    sounds: { off: '无声音', bell: '铃声', drop: '水滴', chord: '和弦' },
    volume: '音量', listen: '试听', quiet: '免打扰时段（无通知和提示音）', from: '从', until: '至',
    quietNow: (until) => `当前处于免打扰时段，${until} 结束。`,
    silent: '“暂无新输出”表示运行中的智能体已有 10 分钟没有输出。',
    hint: '通知显示在 Branchloom 之外，只说明事件类型。Branchloom 位于前台时只播放提示音。两者都只针对此设备上的智能体。',
    failed: '上一条通知未能显示。请检查系统设置中的通知。',
    saveError: '未能保存你的选择，请重试。',
    list: '新事件', more: '还有更多事件。', markRead: '标为已读' },
  ru: { heading: 'Уведомления и звуки о событиях', event: 'Событие', notice: 'Уведомление', sound: 'Звук',
    sounds: { off: 'Без звука', bell: 'Звонок', drop: 'Капля', chord: 'Аккорд' },
    volume: 'Громкость', listen: 'Прослушать', quiet: 'Тихие часы без уведомлений и звуков', from: 'С', until: 'До',
    quietNow: (until) => `Сейчас действуют тихие часы, до ${until}.`,
    silent: '«Без нового вывода» означает, что работающий агент ничего не выводил 10 минут.',
    hint: 'Уведомления появляются вне Branchloom и называют только вид события. Когда Branchloom на переднем плане, звучит только сигнал. Это касается агентов на этом устройстве.',
    failed: 'Последнее уведомление не удалось показать. Проверьте уведомления в настройках системы.',
    saveError: 'Выбор не сохранён. Попробуйте ещё раз.',
    list: 'Новые события', more: 'Есть и другие события.', markRead: 'Отметить как прочитанные' },
};
