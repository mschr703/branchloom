import type { LanguagePreference } from '../language';

function row(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}
const labels = {
  team: row('Teamkarten lassen sich hier keiner geprüften Fassung sicher zuordnen. Dokumentiere deine Probe lokal im Prüfbericht.',
    'Team cards cannot be linked reliably to this tested copy. Record your own test locally in the report.',
    'Le lien entre les cartes d’équipe et cette version ne peut pas être vérifié. Consignez votre essai en local dans le rapport.',
    '无法可靠地将团队卡片与此测试版本关联。请在报告中本地记录测试。', 'Нельзя надёжно связать карточки команды с этой версией. Запишите свою проверку локально в отчёте.'),
  start: row('Rückmeldung zu dieser Ansicht', 'Give feedback on this view', 'Commenter cette vue', '反馈此视图', 'Оставить отзыв об этом виде'),
  target: row('Welche Karte betrifft es?', 'Which card needs attention?', 'Quelle carte est concernée ?', '涉及哪张卡片？', 'К какой карточке относится отзыв?'),
  choose: row('Karte wählen', 'Choose a card', 'Choisir une carte', '选择卡片', 'Выберите карточку'),
  text: row('Was soll sich ändern?', 'What should change?', 'Que faut-il changer ?', '需要改进什么？', 'Что нужно изменить?'),
  voice: row('Diktieren', 'Dictate', 'Dicter', '听写', 'Продиктовать'),
  stop: row('Aufnahme beenden', 'Stop recording', 'Arrêter l’enregistrement', '停止录音', 'Закончить запись'),
  cancelVoice: row('Aufnahme verwerfen', 'Discard recording', 'Supprimer l’enregistrement', '放弃录音', 'Удалить запись'),
  working: row('Text wird lokal erkannt …', 'Transcribing locally…', 'Transcription locale…', '正在本地转写…', 'Локальное распознавание…'),
  image: row('Gezeigte Aufnahme anhängen', 'Attach the image shown above', 'Joindre la capture affichée', '附上当前截图', 'Приложить показанный снимок'),
  impact: row('Ergänzt den Auftrag auf diesem Gerät. Beim nächsten Start sieht der Agent die Ergänzung und das gewählte Bild.',
    'Updates the task on this device. The agent sees your changes and any attached image on its next run.',
    'Modifie la tâche sur cet appareil. Au prochain lancement, l’agent verra votre ajout et toute image jointe.',
    '仅更新此设备上的任务。下次启动时，代理会看到补充内容及所选截图。', 'Изменит задачу на этом устройстве. При следующем запуске агент увидит дополнение и приложенный снимок.'),
  save: row('Karte ergänzen', 'Update card', 'Compléter la carte', '补充卡片', 'Дополнить карточку'),
  cancel: row('Abbrechen', 'Cancel', 'Annuler', '取消', 'Отмена'),
  saved: row('Auftrag ergänzt', 'Task updated', 'Tâche complétée', '已补充任务', 'Задача дополнена'),
  open: row('Karte öffnen', 'Open card', 'Ouvrir la carte', '打开卡片', 'Открыть карточку'),
  receipt: row('Lokaler Prüfbeleg', 'Local test record', 'Preuve du test local', '本地测试记录', 'Локальная запись проверки'),
  card: row('Karte', 'Card', 'Carte', '卡片', 'Карточка'),
  tested: row('Geprüft', 'Tested', 'Testé', '已测试', 'Проверено'),
  viewed: row('Angezeigt', 'Viewed', 'Affiché', '已查看', 'Просмотрено'),
  imageSaved: row('Mit Aufnahme gespeichert', 'Saved with image', 'Enregistré avec la capture', '保存时包含截图', 'Сохранено со снимком'),
  mobile: row('Mobil', 'Mobile', 'Mobile', '移动端', 'Мобильный вид'),
  desktop: row('Desktop', 'Desktop', 'Ordinateur', '桌面端', 'Настольный вид'),
  unavailable: row('Für Rückmeldungen zu älteren Berichten bitte die Karten erneut testen.', 'Retest these cards to give feedback on an older report.',
    'Pour commenter un ancien rapport, testez à nouveau les cartes.', '要反馈以前的报告，请重新测试这些卡片。', 'Чтобы оставить отзыв к старому отчёту, проверьте карточки заново.'),
  changed: row('Der Stand oder dein Zugriff hat sich geändert. Prüfe die Karten erneut.', 'The tested copy or your access changed. Check the cards again.',
    'La version ou vos droits ont changé. Vérifiez à nouveau les cartes.', '版本或访问权限已变更，请重新检查卡片。', 'Изменилась версия или ваши права. Проверьте карточки ещё раз.'),
  retryImage: row('Das Bild konnte nicht gespeichert werden. Versuche es ohne Bild.', 'Could not save the image. Try again without it.',
    'Impossible d’enregistrer la capture. Réessayez sans elle.', '无法保存截图，请取消附图后重试。', 'Не удалось сохранить снимок. Попробуйте без него.'),
  retryText: row('Kürze den Text und entferne Zugangsdaten.', 'Shorten the text and remove any credentials.',
    'Raccourcissez le texte et retirez les identifiants.', '请缩短文字并移除敏感凭据。', 'Сократите текст и удалите учётные данные.'),
};

export const trialText = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][language];
