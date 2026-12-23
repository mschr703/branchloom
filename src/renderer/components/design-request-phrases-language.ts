import { phraseBook } from '../phrase-book';

/** A change request for one selected element, spoken or typed, that becomes a card. */
export const designRequestPhrases = phraseBook({
  'Design-Wunsch als Karte vorbereiten': ['Prepare a design request as a card', 'Préparer une demande de design comme carte', '将设计需求准备为卡片', 'Подготовить запрос по дизайну как карточку'],
  'Änderungswunsch für dieses Element': ['Change request for this element', 'Demande de modification pour cet élément', '对此元素的更改需求', 'Запрос на изменение этого элемента'],
  'Gespeicherter Beleg: {0}': ['Saved record: {0}', 'Relevé enregistré : {0}', '已保存的记录：{0}', 'Сохранённая запись: {0}'],
  'Quelle: {0}': ['Source: {0}', 'Source : {0}', '来源：{0}', 'Источник: {0}'],
  'Karte mit diesem Design-Beleg gespeichert. Kein Agent wurde gestartet.': ['Card saved with this design record. No agent was started.', 'Carte enregistrée avec ce relevé de design. Aucun agent n’a été lancé.', '已保存附带此设计记录的卡片。未启动任何智能体。', 'Карточка с этой записью дизайна сохранена. Агент не запускался.'],
  'Karte öffnen': ['Open card', 'Ouvrir la carte', '打开卡片', 'Открыть карточку'],
  Titel: ['Title', 'Titre', '标题', 'Название'],
  'Ziel und gewünschte Änderung': ['Goal and requested change', 'Objectif et modification souhaitée', '目标和希望的更改', 'Цель и желаемое изменение'],
  'Was soll sich an diesem Element ändern?': ['What should change about this element?', 'Que faut-il changer sur cet élément ?', '此元素需要怎样更改？', 'Что изменить в этом элементе?'],
  'Der Entwurf ist länger als 5000 Zeichen. Kürze den Text vor dem Speichern.': ['The draft is longer than 5,000 characters. Shorten the text before you save it.', 'Le brouillon dépasse 5 000 caractères. Raccourcissez le texte avant de l’enregistrer.', '草稿超过 5,000 个字符。请先缩短文本再保存。', 'Черновик длиннее 5000 символов. Сократите текст перед сохранением.'],
  'Transkribiere…': ['Transcribing…', 'Transcription…', '正在转写…', 'Распознавание…'],
  'Aufnahme beenden': ['End recording', 'Terminer l’enregistrement', '结束录音', 'Закончить запись'],
  'Wunsch aufnehmen': ['Record request', 'Enregistrer la demande', '录制需求', 'Записать запрос'],
  'Aufnahme verwerfen': ['Discard recording', 'Jeter l’enregistrement', '放弃录音', 'Удалить запись'],
  'Aufnahme läuft · maximal 60 Sekunden': ['Recording · 60 seconds at most', 'Enregistrement en cours · 60 secondes maximum', '正在录音 · 最长 60 秒', 'Идёт запись · не более 60 секунд'],
  'Lokale Transkription läuft': ['Transcribing on this device', 'Transcription locale en cours', '正在本地转写', 'Идёт локальное распознавание'],
  'Diktatsprache: {0}. Text vor dem Speichern prüfen und bearbeiten.': ['Dictation language: {0}. Check and edit the text before you save it.', 'Langue de dictée : {0}. Relisez et corrigez le texte avant de l’enregistrer.', '听写语言：{0}。保存前请检查并修改文本。', 'Язык диктовки: {0}. Проверьте и исправьте текст перед сохранением.'],
  'Diktatsprache: {0} oder automatisch erkannt. Text vor dem Speichern prüfen und bearbeiten.': ['Dictation language: {0} or detected automatically. Check and edit the text before you save it.', 'Langue de dictée : {0} ou détectée automatiquement. Relisez et corrigez le texte avant de l’enregistrer.', '听写语言：{0}或自动识别。保存前请检查并修改文本。', 'Язык диктовки: {0} или определяется автоматически. Проверьте и исправьте текст перед сохранением.'],
  'Board-Spalte': ['Board column', 'Colonne du tableau', '看板列', 'Столбец доски'],
  'Warteschlange läuft. Pausiere sie vor dem Anlegen dieser Karte.': ['The queue is running. Pause it before you create this card.', 'La file est en cours. Mettez-la en pause avant de créer cette carte.', '队列正在运行。请先暂停队列，再创建此卡片。', 'Очередь работает. Приостановите её, прежде чем создавать эту карточку.'],
  'Speichere…': ['Saving…', 'Enregistrement…', '正在保存…', 'Сохранение…'],
  'Karte mit Beleg speichern': ['Save card with record', 'Enregistrer la carte avec le relevé', '保存附带记录的卡片', 'Сохранить карточку с записью'],
  Verwerfen: ['Discard', 'Abandonner', '放弃', 'Отменить'],
  'Karte gespeichert, Board konnte nicht aktualisiert werden: {0}': ['Card saved, but the board could not be updated: {0}', 'Carte enregistrée, mais le tableau n’a pas pu être actualisé : {0}', '卡片已保存，但看板无法更新：{0}', 'Карточка сохранена, но доску не удалось обновить: {0}'],
});

export const { useText: useDesignRequestText } = designRequestPhrases;
