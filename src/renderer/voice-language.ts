import type { LanguagePreference } from './language';
import type { VoiceProblem } from './voice-recorder';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });

const strings = {
  title: line('Spracheingabe', 'Voice input', 'Saisie vocale', '语音输入', 'Голосовой ввод'),
  opening: line('Mikrofon wird geöffnet …', 'Opening the microphone …', 'Ouverture du microphone…', '正在打开麦克风…', 'Микрофон включается…'),
  recording: line('Aufnahme läuft', 'Recording', 'Enregistrement en cours', '正在录音', 'Идёт запись'),
  working: line('Text wird erkannt …', 'Recognizing the text …', 'Reconnaissance du texte…', '正在识别文字…', 'Распознаётся текст…'),
  limit: line('Nach 60 Sekunden endet jede Aufnahme.', 'Every recording ends after 60 seconds.', 'Chaque enregistrement s’arrête après 60 secondes.', '每次录音最长 60 秒。', 'Любая запись заканчивается через 60 секунд.'),
  lost: line('Das Mikrofon wurde getrennt.', 'The microphone was disconnected.', 'Le microphone a été déconnecté.', '麦克风已断开。', 'Микрофон отключился.'),
  cancel: line('Abbrechen', 'Cancel', 'Annuler', '取消', 'Отменить'),
  cancelRecording: line('Aufnahme verwerfen', 'Discard recording', 'Jeter l’enregistrement', '放弃录音', 'Удалить запись'),
  close: line('Schließen', 'Close', 'Fermer', '关闭', 'Закрыть'),

  short: line('Halte die Taste gedrückt, solange du sprichst.', 'Hold the key down while you speak.', 'Maintenez la touche pendant que vous parlez.', '说话时请一直按住按键。', 'Удерживайте клавишу, пока говорите.'),
  noField: line('Klicke zuerst in ein Textfeld.', 'Click into a text field first.', 'Cliquez d’abord dans un champ de texte.', '请先点击一个文本框。', 'Сначала щёлкните в текстовое поле.'),
  secret: line('In Feldern für Passwörter, Schlüssel und Codes startet keine Aufnahme.', 'No recording starts in fields for passwords, keys and codes.', 'Aucun enregistrement dans les champs de mot de passe, de clé ou de code.', '在密码、密钥和代码字段中不会录音。', 'В полях для паролей, ключей и кодов запись не начинается.'),
  locked: line('Der Rechner wurde gesperrt. Die Aufnahme ist verworfen.', 'The computer was locked. The recording was discarded.', 'L’ordinateur a été verrouillé. L’enregistrement a été supprimé.', '电脑已锁定，录音已放弃。', 'Компьютер был заблокирован. Запись удалена.'),

  heldLabel: line('Erkannter Text', 'Recognized text', 'Texte reconnu', '识别出的文字', 'Распознанный текст'),
  moved: line('Das Textfeld hat gewechselt, deshalb wurde nichts eingesetzt.', 'The text field changed, so nothing was inserted.', 'Le champ de texte a changé, rien n’a donc été inséré.', '文本框已改变，因此没有插入文字。', 'Поле сменилось, поэтому текст не вставлен.'),
  full: line('Der Text ist zu lang für dieses Feld. Kürze ihn hier.', 'The text is too long for this field. Shorten it here.', 'Le texte est trop long pour ce champ. Raccourcissez-le ici.', '文字太长，此字段放不下。请在这里缩短。', 'Текст слишком длинный для этого поля. Сократите его здесь.'),
  terminal: line('Prüfe den Text. Er kommt erst ins Terminal, wenn du ihn einsetzt.', 'Check the text. It goes into the terminal only when you insert it.', 'Vérifiez le texte. Il n’arrive dans le terminal que si vous l’insérez.', '请检查文字。只有点击插入后，它才会进入终端。', 'Проверьте текст. Он попадёт в терминал, только когда вы его вставите.'),
  terminalEnter: line('Eingesetzt wird nur der Text. Enter drückst du selbst.', 'Only the text is inserted. You press Enter yourself.', 'Seul le texte est inséré. Vous appuyez vous-même sur Entrée.', '只插入文字，Enter 键由您自己按。', 'Вставляется только текст. Enter вы нажимаете сами.'),
  insertInto: line('In „{field}“ einsetzen', 'Insert into “{field}”', 'Insérer dans « {field} »', '插入“{field}”', 'Вставить в «{field}»'),
  insert: line('Einsetzen', 'Insert', 'Insérer', '插入', 'Вставить'),
  pickField: line('Klicke in das Feld, in das der Text soll.', 'Click into the field where the text should go.', 'Cliquez dans le champ où le texte doit aller.', '请点击要放入文字的字段。', 'Щёлкните в поле, куда нужно вставить текст.'),
  copy: line('Kopieren', 'Copy', 'Copier', '复制', 'Копировать'),
  copied: line('Kopiert', 'Copied', 'Copié', '已复制', 'Скопировано'),
  key: line('Taste zum Diktieren', 'Key for dictation', 'Touche pour dicter', '听写按键', 'Клавиша для диктовки'),
  keyHint: line('Klicke in ein Textfeld, halte die Taste gedrückt und sprich. Nach dem Loslassen steht der Text an der Schreibmarke, in einem Terminal prüfst du ihn zuerst. Er wird nie von selbst gesendet. Die Aufnahme bleibt auf diesem Gerät und wird danach verworfen.',
    'Click into a text field, hold the key down and speak. After you let go, the text appears at the cursor; for a terminal you check it first. It is never sent by itself. The recording stays on this device and is discarded afterwards.',
    'Cliquez dans un champ de texte, maintenez la touche et parlez. Quand vous la relâchez, le texte apparaît au curseur ; dans un terminal, vous le vérifiez d’abord. Il n’est jamais envoyé tout seul. L’enregistrement reste sur cet appareil, puis il est supprimé.',
    '点击文本框，按住按键说话。松开后，文字会出现在光标处；在终端中需要您先检查。文字绝不会自动发送。录音只保留在此设备上，之后会被删除。',
    'Щёлкните в текстовое поле, удерживайте клавишу и говорите. Когда вы её отпустите, текст появится у курсора, а для терминала вы его сначала проверите. Сам он никогда не отправляется. Запись остаётся на этом устройстве и затем удаляется.'),
  microphone: line('Mikrofon', 'Microphone', 'Microphone', '麦克风', 'Микрофон'),
  microphoneSystem: line('Standard des Systems', 'System default', 'Par défaut du système', '系统默认', 'Как в системе'),
  microphoneNumber: line('Mikrofon {number}', 'Microphone {number}', 'Microphone {number}', '麦克风 {number}', 'Микрофон {number}'),
  microphoneGone: line('Gewähltes Mikrofon, nicht angeschlossen', 'Chosen microphone, not connected', 'Microphone choisi, non connecté', '所选麦克风（未连接）', 'Выбранный микрофон, не подключён'),
  tail: line('Nachlauf', 'Stop delay', 'Délai d’arrêt', '延迟停止', 'Задержка остановки'),
  tailHint: line('So lange hört das Mikrofon nach dem Loslassen noch zu, damit das letzte Wort nicht fehlt.', 'How long the microphone keeps listening after you let go, so the last word is not cut off.', 'Durée d’écoute après avoir relâché la touche, pour ne pas couper le dernier mot.', '松开按键后麦克风继续收听的时间，避免漏掉最后一个词。', 'Сколько микрофон слушает после отпускания, чтобы не потерять последнее слово.'),
  tailNone: line('Ohne', 'None', 'Aucune', '无', 'Нет'),
  detect: line('Sprache automatisch erkennen', 'Detect the language automatically', 'Détecter la langue automatiquement', '自动识别语言', 'Определять язык автоматически'),
  detectHint: line('Mit „Leicht“ darf eine Aufnahme dann auch in einer anderen der fünf Sprachen sein. Die Diktatsprache gilt weiter für sehr kurze Aufnahmen und wenn die Sprache unklar bleibt. „Ausgewogen“ erkennt die Sprache immer selbst, aber kein Chinesisch.',
    'With “Light”, a recording may then also be in another of the five languages. The dictation language still applies to very short recordings and when the language stays unclear. “Balanced” always detects the language by itself, but not Chinese.',
    'Avec « Léger », un enregistrement peut alors être dans une autre des cinq langues. La langue de dictée reste utilisée pour les enregistrements très courts et quand la langue n’est pas claire. « Équilibré » détecte toujours la langue lui-même, sauf le chinois.',
    '使用“轻量”时，录音也可以是五种语言中的另一种。录音很短或无法确定语言时，仍使用所选听写语言。“均衡”始终自动识别语言，但不支持中文。',
    'С моделью «Лёгкая» запись может быть и на другом из пяти языков. Для очень коротких записей и когда язык неясен, действует выбранный язык диктовки. «Сбалансированная» всегда определяет язык сама, но не знает китайского.'),
  tryOut: line('Ausprobieren', 'Try it out', 'Essayer', '试一试', 'Попробовать'),
  tryHint: line('Dieser Text wird nicht gespeichert.', 'This text is not saved.', 'Ce texte n’est pas enregistré.', '此文字不会保存。', 'Этот текст не сохраняется.'),
  tryNoKey: line('Lege zuerst oben eine Taste fest.', 'Set a key above first.', 'Définissez d’abord une touche ci-dessus.', '请先在上方设置按键。', 'Сначала задайте клавишу выше.'),
  discard: line('Verwerfen', 'Discard', 'Supprimer', '放弃', 'Удалить'),
};
export type VoiceText = Record<keyof typeof strings, string>;
export const voiceText = (language: LanguagePreference) =>
  Object.fromEntries(Object.entries(strings).map(([key, value]) => [key, value[language]])) as VoiceText;

const problems: Record<VoiceProblem | 'recognition', Record<LanguagePreference, string>> = {
  unavailable: line('Dieses System unterstützt die Mikrofonaufnahme nicht.', 'This system does not support microphone recording.', 'Ce système ne permet pas l’enregistrement au microphone.', '此系统不支持麦克风录音。', 'Система не поддерживает запись с микрофона.'),
  denied: line('Das System erlaubt keinen Zugriff auf das Mikrofon. Du findest den Schalter in den Datenschutzeinstellungen von Windows.', 'The system does not allow access to the microphone. The switch is in the privacy settings of Windows.', 'Le système refuse l’accès au microphone. Le réglage se trouve dans les paramètres de confidentialité de Windows.', '系统不允许使用麦克风。可以在 Windows 的隐私设置中打开。', 'Система не разрешает доступ к микрофону. Переключатель находится в параметрах конфиденциальности Windows.'),
  none: line('Es ist kein Mikrofon angeschlossen.', 'No microphone is connected.', 'Aucun microphone n’est connecté.', '未连接麦克风。', 'Микрофон не подключён.'),
  missing: line('Das gewählte Mikrofon ist nicht angeschlossen.', 'The chosen microphone is not connected.', 'Le microphone choisi n’est pas connecté.', '所选麦克风未连接。', 'Выбранный микрофон не подключён.'),
  inUse: line('Das Mikrofon lässt sich nicht öffnen. Vielleicht benutzt es gerade ein anderes Programm.', 'The microphone cannot be opened. Another program may be using it.', 'Impossible d’ouvrir le microphone. Un autre programme l’utilise peut-être.', '无法打开麦克风，可能正被其他程序使用。', 'Микрофон не открывается. Возможно, им пользуется другая программа.'),
  busy: line('Es läuft schon eine andere Aufnahme.', 'Another recording is already running.', 'Un autre enregistrement est déjà en cours.', '已有另一段录音正在进行。', 'Уже идёт другая запись.'),
  failed: line('Die Aufnahme ist fehlgeschlagen.', 'Recording failed.', 'Échec de l’enregistrement.', '录音失败。', 'Не удалось записать звук.'),
  empty: line('Die Aufnahme ist leer.', 'The recording is empty.', 'L’enregistrement est vide.', '录音为空。', 'Запись пуста.'),
  tooLarge: line('Die Aufnahme ist zu groß. Sprich in kürzeren Abschnitten.', 'The recording is too large. Speak in shorter parts.', 'L’enregistrement est trop volumineux. Parlez par passages plus courts.', '录音太大，请分段说。', 'Запись слишком большая. Говорите короче.'),
  noModel: line('Für diese Diktatsprache ist noch kein Sprachmodell geladen. Du kannst es unter Einstellungen > Spracheingabe laden.', 'No speech model is loaded for this dictation language yet. You can download one under Settings > Voice input.', 'Aucun modèle vocal n’est encore installé pour cette langue de dictée. Vous pouvez en télécharger un dans Paramètres > Saisie vocale.', '此听写语言尚未下载语音模型。可以在“设置 > 语音输入”中下载。', 'Для этого языка диктовки ещё не загружена модель речи. Загрузить её можно в разделе «Настройки > Голосовой ввод».'),
  recognition: line('Der Text ließ sich nicht erkennen.', 'The text could not be recognized.', 'Le texte n’a pas pu être reconnu.', '无法识别文字。', 'Не удалось распознать текст.'),
};
export const voiceProblem = (problem: VoiceProblem | 'recognition', language: LanguagePreference) => problems[problem][language];
