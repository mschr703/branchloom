import type { SpeechModelProblem } from '../../shared/speech-models';
import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });

const strings = {
  title: line('Spracherkennung', 'Speech recognition', 'Reconnaissance vocale', '语音识别', 'Распознавание речи'),
  intro: line('Die Erkennung läuft auf diesem Gerät, auch ohne Internet. Dafür brauchst du einmal ein Sprachmodell. Branchloom lädt es erst, wenn du es hier anklickst.',
    'Recognition runs on this device, also without internet. You need a speech model for it once. Branchloom downloads it only after you click it here.',
    'La reconnaissance se fait sur cet appareil, même sans Internet. Il faut pour cela un modèle vocal, une seule fois. Branchloom ne le télécharge que si vous cliquez ici.',
    '识别在此设备上进行，无需联网。为此需要下载一次语音模型。只有您在这里点击后，Branchloom 才会下载。',
    'Распознавание идёт на этом устройстве, даже без интернета. Для этого один раз нужна модель речи. Branchloom загрузит её, только если нажать здесь.'),
  free: line('Frei auf diesem Laufwerk: {size}', 'Free on this drive: {size}', 'Libre sur ce disque : {size}', '此磁盘可用空间：{size}', 'Свободно на этом диске: {size}'),
  light: line('Leicht', 'Light', 'Léger', '轻量', 'Лёгкая'),
  lightHint: line('Braucht wenig Speicher und reicht für kurze Texte.', 'Needs little memory and is enough for short texts.', 'Demande peu de mémoire et suffit pour les textes courts.', '占用内存少，适合短文字。', 'Требует мало памяти, хватает для коротких текстов.'),
  balanced: line('Ausgewogen', 'Balanced', 'Équilibré', '均衡', 'Сбалансированная'),
  balancedHint: line('Versteht Wörter genauer, braucht aber mehr Platz und Speicher. Kann kein Chinesisch.', 'Understands words more accurately but needs more space and memory. Knows no Chinese.', 'Comprend mieux les mots, mais demande plus d’espace et de mémoire. Ne connaît pas le chinois.', '识别更准确，但占用更多空间和内存。不支持中文。', 'Точнее распознаёт слова, но требует больше места и памяти. Не знает китайского.'),
  chinese: line('Chinesisch', 'Chinese', 'Chinois', '中文', 'Китайский'),
  chineseHint: line('Versteht Chinesisch genauer als „Leicht“ und schreibt in Kurzzeichen, auch mit englischen Wörtern dazwischen. Branchloom benutzt es von selbst, wenn die Diktatsprache Chinesisch ist.', 'Understands Chinese more accurately than “Light” and writes simplified characters, also with English words in between. Branchloom uses it by itself when the dictation language is Chinese.', 'Comprend mieux le chinois que « Léger » et écrit en caractères simplifiés, même avec des mots anglais. Branchloom l’utilise tout seul quand la langue de dictée est le chinois.', '中文识别比“轻量”更准确，输出简体字，也能识别夹杂的英文单词。听写语言为中文时，Branchloom 会自动使用它。', 'Понимает китайский точнее, чем «Лёгкая», и пишет упрощёнными иероглифами, в том числе с английскими словами. Branchloom использует её сама, когда язык диктовки китайский.'),
  model: line('Modell', 'Model', 'Modèle', '模型', 'Модель'),
  by: line('{name} von {author}', '{name} by {author}', '{name} de {author}', '{author} 的 {name}', '{name}, {author}'),
  languages: line('Sprachen', 'Languages', 'Langues', '语言', 'Языки'),
  details: line('Einzelheiten', 'Details', 'Détails', '详细信息', 'Подробности'),
  sizes: line('{download} Download, {disk} auf dem Gerät', '{download} download, {disk} on the device', '{download} à télécharger, {disk} sur l’appareil', '下载 {download}，占用磁盘 {disk}', 'загрузка {download}, на устройстве {disk}'),
  memory: line('Arbeitsspeicher', 'Memory', 'Mémoire vive', '内存', 'Оперативная память'),
  about: line('etwa {size} beim Erkennen', 'about {size} while recognizing', 'environ {size} pendant la reconnaissance', '识别时约 {size}', 'около {size} при распознавании'),
  license: line('Lizenz', 'License', 'Licence', '许可证', 'Лицензия'),
  source: line('Quelle', 'Source', 'Source', '来源', 'Источник'),
  converted: line('Umgewandelt und verkleinert von k2-fsa, geladen von github.com', 'Converted and made smaller by k2-fsa, downloaded from github.com', 'Converti et réduit par k2-fsa, téléchargé depuis github.com', '由 k2-fsa 转换并压缩，从 github.com 下载', 'Преобразовано и уменьшено k2-fsa, загрузка с github.com'),
  original: line('Zum Original', 'View original', 'Voir l’original', '查看原版', 'Открыть оригинал'),
  load: line('Laden', 'Download', 'Télécharger', '下载', 'Загрузить'),
  resume: line('Weiter laden', 'Continue download', 'Reprendre', '继续下载', 'Продолжить загрузку'),
  verify: line('Prüfen und einrichten', 'Check and install', 'Vérifier et installer', '验证并安装', 'Проверить и установить'),
  reload: line('Neu laden', 'Download again', 'Télécharger à nouveau', '重新下载', 'Загрузить заново'),
  cancel: line('Abbrechen', 'Cancel', 'Annuler', '取消', 'Отменить'),
  discard: line('Verwerfen', 'Discard', 'Supprimer', '放弃', 'Удалить'),
  remove: line('Entfernen', 'Remove', 'Supprimer', '移除', 'Удалить'),
  keep: line('Behalten', 'Keep', 'Conserver', '保留', 'Оставить'),
  confirm: line('Dieses Modell entfernen? Das macht {size} frei.', 'Remove this model? This frees {size}.', 'Supprimer ce modèle ? Cela libère {size}.', '移除此模型？可释放 {size}。', 'Удалить эту модель? Освободится {size}.'),
  loading: line('{done} von {total} geladen', '{done} of {total} downloaded', '{done} sur {total} téléchargés', '已下载 {done}，共 {total}', 'Загружено {done} из {total}'),
  downloaded: line('Download vollständig. Die Datei liegt auf diesem Gerät.', 'Download complete. The file is on this device.', 'Téléchargement terminé. Le fichier est sur cet appareil.', '下载完成，文件已保存在此设备上。', 'Загрузка завершена. Файл уже на устройстве.'),
  remaining: line('Noch {size} zu laden', '{size} left to download', 'Il reste {size} à télécharger', '还需下载 {size}', 'Осталось загрузить {size}'),
  unavailable: line('Die Sprachmodelle lassen sich gerade nicht abrufen.', 'Speech model status is unavailable.', 'L’état des modèles vocaux est indisponible.', '暂时无法获取语音模型状态。', 'Не удалось получить сведения о моделях речи.'),
  otherModel: line('Gerade wird ein anderes Sprachmodell eingerichtet.', 'Another speech model is being installed.', 'Un autre modèle vocal est en cours d’installation.', '正在安装另一个语音模型。', 'Устанавливается другая модель речи.'),
  checking: line('Wird geprüft …', 'Checking …', 'Vérification…', '正在检查…', 'Проверяется…'),
  unpacking: line('Wird entpackt …', 'Unpacking …', 'Décompression…', '正在解压…', 'Распаковывается…'),
  ready: line('Geladen und geprüft', 'Downloaded and checked', 'Téléchargé et vérifié', '已下载并检查', 'Загружена и проверена'),
  incomplete: line('Die Dateien auf dem Gerät sind unvollständig.', 'The files on the device are incomplete.', 'Les fichiers sur l’appareil sont incomplets.', '设备上的文件不完整。', 'Файлы на устройстве неполные.'),
  python: line('Auf diesem Gerät gibt es noch die frühere Einrichtung mit Python. Branchloom benutzt sie, solange kein passendes Modell geladen ist.',
    'The earlier setup with Python is still on this device. Branchloom uses it as long as no suitable model is downloaded.',
    'L’ancienne installation avec Python est encore sur cet appareil. Branchloom l’utilise tant qu’aucun modèle adapté n’est téléchargé.',
    '此设备上仍保留以前的 Python 设置。在下载合适的模型之前，Branchloom 会使用它。',
    'На этом устройстве ещё есть прежняя настройка с Python. Branchloom использует её, пока не загружена подходящая модель.'),
};
export type SpeechModelText = Record<keyof typeof strings, string>;
export const speechModelText = (language: LanguagePreference) =>
  Object.fromEntries(Object.entries(strings).map(([key, value]) => [key, value[language]])) as SpeechModelText;

const problems: Record<SpeechModelProblem, Record<LanguagePreference, string>> = {
  version: line('Der Anbieter hat die Modelldatei geändert. Prüfe, ob es ein Branchloom-Update gibt.', 'The provider changed the model file. Check for a Branchloom update.', 'Le fournisseur a modifié le fichier du modèle. Vérifiez les mises à jour de Branchloom.', '提供方已更改模型文件。请检查 Branchloom 更新。', 'Поставщик изменил файл модели. Проверьте обновления Branchloom.'),
  offline: line('Der Download ist abgebrochen. Prüfe die Internetverbindung.', 'The download was interrupted. Check the internet connection.', 'Le téléchargement a été interrompu. Vérifiez la connexion Internet.', '下载中断。请检查网络连接。', 'Загрузка прервалась. Проверьте подключение к интернету.'),
  server: line('Der Server hat die angeforderte Datei nicht geliefert. Versuche es später erneut.', 'The server did not return the requested file. Try again later.', 'Le serveur n’a pas fourni le fichier demandé. Réessayez plus tard.', '服务器未返回所请求的文件。请稍后重试。', 'Сервер не предоставил запрошенный файл. Повторите попытку позже.'),
  checking: line('Die Prüfung wurde unterbrochen. Du kannst die Datei erneut prüfen.', 'Verification stopped. You can check the file again.', 'La vérification s’est interrompue. Vous pouvez vérifier le fichier à nouveau.', '验证中断。你可以重新验证该文件。', 'Проверка прервалась. Можно проверить файл снова.'),
  unpacking: line('Das Archiv wurde geprüft. Beim Entpacken gab es einen Fehler.', 'The archive passed verification, but unpacking failed.', 'L’archive a été vérifiée. La décompression a échoué.', '压缩包已通过验证，但解压失败。', 'Архив прошёл проверку, но его не удалось распаковать.'),
  space: line('Auf dem Laufwerk ist zu wenig Platz.', 'There is not enough space on the drive.', 'L’espace disque est insuffisant.', '磁盘空间不足。', 'На диске не хватает места.'),
  damaged: line('Die geladene Datei war beschädigt und wurde gelöscht. Lade sie noch einmal.', 'The downloaded file was damaged and has been deleted. Download it again.', 'Le fichier téléchargé était endommagé et a été supprimé. Téléchargez-le à nouveau.', '下载的文件已损坏并被删除。请重新下载。', 'Загруженный файл повреждён и удалён. Загрузите его ещё раз.'),
  failed: line('Das Modell ließ sich nicht einrichten.', 'The model could not be set up.', 'Le modèle n’a pas pu être installé.', '无法设置此模型。', 'Не удалось установить модель.'),
};
export const speechModelProblem = (problem: SpeechModelProblem, language: LanguagePreference) => problems[problem][language];
