import type { LanguagePreference } from '../language';

const labels = {
  create: ['Termin vorschlagen', 'Suggest an event', 'Proposer un rendez-vous', '提议会议', 'Предложить встречу'],
  move: ['Verschiebung prüfen', 'Review reschedule', 'Vérifier le report', '检查改期', 'Проверить перенос'],
  cancel: ['Absage prüfen', 'Review cancellation', 'Vérifier l’annulation', '检查取消', 'Проверить отмену'],
  dismiss: ['Schließen', 'Close', 'Fermer', '关闭', 'Закрыть'],
  sharing: ['Nur die bestätigten Felder erscheinen im Teamkalender. Das Gespräch bleibt privat.',
    'Only confirmed fields appear in the team calendar. The conversation stays private.',
    'Seuls les champs confirmés figurent au calendrier partagé. La discussion reste privée.',
    '仅确认的字段会显示在团队日历中。对话保持私密。',
    'В общий календарь попадут только подтверждённые поля. Разговор останется личным.'],
  find: ['Setze den genauen Titel eines einzelnen bevorstehenden Termins in Anführungszeichen oder wähle ihn im Kalender.',
    'Quote the exact title of one upcoming event or select it in the calendar.',
    'Indiquez le titre exact d’un rendez-vous à venir entre guillemets ou sélectionnez-le dans le calendrier.',
    '请用引号标出某个即将开始的会议的准确标题，或在日历中选择。',
    'Укажите точное название одной предстоящей встречи в кавычках или выберите её в календаре.'],
  denied: ['Nur Inhaber und Admins mit Aufgabenrechten können Teamtermine ändern.',
    'Only owners and admins with task management access can change team events.',
    'Seuls les propriétaires et administrateurs autorisés à gérer les tâches peuvent modifier les rendez-vous.',
    '只有具有任务管理权限的所有者和管理员才能更改团队会议。',
    'Менять встречи могут только владельцы и администраторы с правом управления задачами.'],
  results: ['Agentenabschlüsse anzeigen', 'Show run outcomes', 'Afficher les résultats des exécutions', '显示运行结果', 'Показать итоги запусков'],
  reminder: ['Erinnerung fällig', 'Reminder due', 'Rappel en attente', '提醒时间已到', 'Пора напомнить'],
  closed: ['Ist Branchloom beendet, erinnert es nur, wenn das in den Mitteilungen eingeschaltet ist. Sonst steht die Erinnerung beim nächsten Öffnen in der Glocke, bis zu 24 Stunden nach Beginn.',
    'After you quit Branchloom, it reminds you only if you turned that on in the notification settings. Otherwise the reminder is in the bell when you open it again, up to 24 hours after the start.',
    'Une fois Branchloom fermé, il ne rappelle le rendez-vous que si vous l’avez activé dans les notifications. Sinon, le rappel se trouve dans la cloche à la réouverture, jusqu’à 24 h après le début.',
    '退出 Branchloom 后，只有在通知设置中开启该选项才会提醒。否则，重新打开时提醒会显示在铃铛中，最晚到会议开始后 24 小时。',
    'Когда Branchloom закрыт, он напоминает, только если это включено в настройках уведомлений. Иначе напоминание появится в колокольчике при следующем открытии, не позже 24 часов с начала встречи.'],
} as const;

export const meetingCopy = (language: LanguagePreference) =>
  (key: keyof typeof labels) => labels[key][({ de: 0, en: 1, fr: 2, 'zh-CN': 3, ru: 4 } as const)[language]];
