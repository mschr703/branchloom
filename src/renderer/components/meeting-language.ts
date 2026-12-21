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
  closed: ['Erinnerungen erscheinen nur in der App. Beim nächsten Öffnen können sie bis zu 24 Stunden nach Beginn nachgeholt werden.',
    'Reminders appear in the app only. Reopening can show missed reminders up to 24 hours after the start.',
    'Les rappels apparaissent dans l’application. À la réouverture, les rappels manqués restent possibles 24 h après le début.',
    '提醒仅在应用内显示。重新打开时，会议开始后 24 小时内可补发提醒。',
    'Напоминания видны только в приложении. После открытия пропущенные напоминания доступны до 24 часов с начала встречи.'],
} as const;

export const meetingCopy = (language: LanguagePreference) =>
  (key: keyof typeof labels) => labels[key][({ de: 0, en: 1, fr: 2, 'zh-CN': 3, ru: 4 } as const)[language]];
