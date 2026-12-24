import { phraseBook } from '../phrase-book';

export const viewFailureText = phraseBook({
  '„{0}“ lässt sich gerade nicht anzeigen': ['“{0}” cannot be shown right now', '« {0} » ne peut pas s’afficher pour le moment', '“{0}”暂时无法显示', '«{0}» сейчас не открывается'],
  'Diese Karte lässt sich gerade nicht anzeigen': ['This card cannot be shown right now', 'Cette carte ne peut pas s’afficher pour le moment', '此卡片暂时无法显示', 'Эта карточка сейчас не открывается'],
  'Das Gespräch lässt sich gerade nicht anzeigen': ['The conversation cannot be shown right now', 'La conversation ne peut pas s’afficher pour le moment', '对话暂时无法显示', 'Разговор сейчас не открывается'],
  'Branchloom lässt sich gerade nicht anzeigen': ['Branchloom cannot be shown right now', 'Branchloom ne peut pas s’afficher pour le moment', 'Branchloom 暂时无法显示', 'Branchloom сейчас не отображается'],
  'In der Anzeige ist ein Fehler passiert. Gespeichertes und laufende Agenten sind davon nicht betroffen.': [
    'Something went wrong on screen. Saved work and running agents are not affected.',
    'Une erreur d’affichage s’est produite. Le travail enregistré et les agents en cours ne sont pas touchés.',
    '界面显示出错。已保存的内容和正在运行的智能体不受影响。',
    'Произошла ошибка отображения. Сохранённые данные и работающие агенты не затронуты.'],
  'Noch einmal versuchen': ['Try again', 'Réessayer', '重试', 'Попробовать снова'],
  'Branchloom neu laden': ['Reload Branchloom', 'Recharger Branchloom', '重新加载 Branchloom', 'Перезагрузить Branchloom'],
  'Fehler kopieren': ['Copy error', 'Copier l’erreur', '复制错误信息', 'Скопировать ошибку'],
  'Fehler kopiert': ['Error copied', 'Erreur copiée', '已复制错误信息', 'Ошибка скопирована'],
  'Karte schließen': ['Close card', 'Fermer la carte', '关闭卡片', 'Закрыть карточку'],
});
