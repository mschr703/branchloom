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
  'Eine Datei für diese Ansicht fehlt. Das kann nach einem Update passieren. Lade das Fenster neu. Laufende Agenten arbeiten weiter.': [
    'A file for this view is missing. This can happen after an update. Reload the window. Running agents will keep working.',
    'Il manque un fichier pour cette vue. Cela peut arriver après une mise à jour. Recharge la fenêtre. Les agents en cours poursuivront leur travail.',
    '此视图缺少一个文件，更新后可能会出现这种情况。请重新加载窗口。正在运行的智能体会继续工作。',
    'Для этого раздела не хватает файла. Такое бывает после обновления. Перезагрузите окно. Запущенные агенты продолжат работу.'],
  'Das Fenster bleibt offen. Sichere erst deine Eingaben und warte, bis offene Änderungen gespeichert sind.': [
    'The window will stay open. Save your drafts and wait for pending changes to finish saving.',
    'La fenêtre reste ouverte. Enregistre tes brouillons et attends la fin des enregistrements en cours.',
    '窗口将保持打开。请先保存草稿，等待更改保存完毕。',
    'Окно останется открытым. Сохраните черновики и дождитесь завершения сохранения изменений.'],
  'Fehler kopieren': ['Copy error', 'Copier l’erreur', '复制错误信息', 'Скопировать ошибку'],
  'Fehler kopiert': ['Error copied', 'Erreur copiée', '已复制错误信息', 'Ошибка скопирована'],
  'Karte schließen': ['Close card', 'Fermer la carte', '关闭卡片', 'Закрыть карточку'],
});
