import { phraseBook } from '../phrase-book';

export const useAppointmentText = phraseBook({
  'Privater Termin': ['Private event', 'Événement privé', '私人日程', 'Личное событие'],
  'Nur auf diesem Gerät. Die Angaben bleiben außerhalb des Teams und von Google Kalender.': [
    'Only on this device. Details stay out of the team and Google Calendar.',
    'Sur cet appareil uniquement. Les détails restent privés, en dehors de l’équipe et de Google Agenda.',
    '仅保存在此设备上，不会共享到团队或 Google 日历。',
    'Сведения хранятся на этом устройстве. Команда и Google Календарь их не получают.'],
  'Wähle einen Tag, um einen privaten Termin anzulegen.': [
    'Pick a day to add a private event.', 'Choisissez un jour pour ajouter un événement privé.',
    '选择一天来创建私人日程。', 'Выберите день, чтобы добавить личное событие.'],
  'Ort oder Link': ['Location or link', 'Lieu ou lien', '地点或链接', 'Место или ссылка'],
  'Ein Termin darf höchstens 24 Stunden dauern.': [
    'An event can last up to 24 hours.', 'Un événement peut durer jusqu’à 24 heures.',
    '日程最长可持续 24 小时。', 'Продолжительность события не должна превышать 24 часа.'],
  'Ein Teamtermin darf höchstens 20 Personen haben.': [
    'A team event can have up to 20 people.', 'Un rendez-vous d’équipe peut réunir jusqu’à 20 personnes.',
    '团队日程最多可包含 20 人。', 'В событии команды может участвовать не более 20 человек.'],
  'Es gibt bereits 500 private Termine. Sage zuerst einen davon ab.': [
    'There are already 500 private events. Cancel one first.', 'Vous avez déjà 500 événements privés. Annulez-en un avant de continuer.',
    '已有 500 个私人日程，请先取消其中一个。', 'Достигнут предел в 500 личных событий. Сначала отмените одно из них.'],
  'Speichern fehlgeschlagen. Prüfe die Eingaben und versuche es erneut.': [
    'Could not save. Check the details and try again.', 'Échec de l’enregistrement. Vérifiez les informations et réessayez.',
    '无法保存。请检查内容并重试。', 'Не удалось сохранить. Проверьте данные и повторите попытку.'],
  'Dabei': ['People', 'Avec', '参与者', 'Участники'],
  'Mit @ jemanden dazuholen': ['Use @ to add someone', 'Ajoutez quelqu’un avec @', '输入 @ 添加成员', 'Добавьте кого-то через @'],
  '{0} entfernen': ['Remove {0}', 'Retirer {0}', '移除{0}', 'Убрать: {0}'],
  'In diesem Projekt heißt niemand so.': [
    'Nobody in this project has that name.', 'Personne ne porte ce nom dans ce projet.', '此项目中没有叫这个名字的人。', 'В этом проекте нет никого с таким именем.'],
  'erinnert alle, die dabei sind': ['reminds everybody who is in it', 'rappelle le rendez-vous à tous', '提醒所有参与者', 'напомнит всем участникам'],
  'Der Manager erinnert alle': ['The manager reminds everybody', 'Le gestionnaire le rappelle à tous', '管理器提醒所有人', 'Менеджер напомнит всем'],
  '{0} vorher': ['{0} before', '{0} avant', '提前{0}', 'за {0}'],
  'Er kennt den Termin auch im Chat. Abgeschaltete Erinnerungen und Ruhezeiten gelten weiterhin.': [
    'It also knows the event in the chat. Muted reminders and quiet hours still apply.',
    'Il connaît aussi l’événement dans la discussion. Les rappels désactivés et les heures de silence restent en vigueur.',
    '管理器在聊天中也了解此日程。个人关闭提醒和免打扰时段仍然有效。',
    'Он знает о событии и в чате. Отключённые напоминания и тихие часы по-прежнему учитываются.'],
  'Aktualisiere den Teamserver für Erinnerungen mit eigenem Vorlauf.': [
    'Update the team server to set a reminder time for this event.',
    'Mettez à jour le serveur d’équipe pour définir un délai pour cet événement.',
    '请更新团队服务器以设置此日程的提醒时间。', 'Обновите сервер команды, чтобы выбрать время напоминания для события.'],
}).useText;
