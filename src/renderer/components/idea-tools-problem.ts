import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';

function line(en: string, fr: string, zh: string, ru: string) {
  return { en, fr, 'zh-CN': zh, ru };
}

type Texts = ReturnType<typeof line>;

/**
 * The core explains problems in German. German keeps that exact sentence, other languages get the same
 * meaning here. A message without an entry stays visible instead of being replaced by a guess.
 */
const known: ReadonlyArray<readonly [RegExp, Texts]> = [
  [/noch nicht verbunden/, line('Trello is not connected yet.', 'Trello n’est pas encore connecté.', '尚未连接 Trello。', 'Trello ещё не подключён.')],
  [/Verbindung (?:konnte nicht|ist beschädigt)/, line('The Trello connection saved on this device cannot be read. Disconnect and connect again.',
    'La connexion Trello enregistrée sur cet appareil est illisible. Déconnectez-vous puis reconnectez-vous.',
    '无法读取此设备上保存的 Trello 连接。请断开后重新连接。', 'Сохранённое на этом устройстве подключение Trello не читается. Отключите его и подключите снова.')],
  [/Sichere Windows-Speicherung/, line('Secure storage is unavailable on this device right now. Nothing was saved.',
    'Le stockage sécurisé est indisponible sur cet appareil pour le moment. Rien n’a été enregistré.',
    '此设备上的安全存储目前不可用。未保存任何内容。', 'Защищённое хранилище на этом устройстве сейчас недоступно. Ничего не сохранено.')],
  [/nicht sicher gespeichert/, line('The Trello access could not be stored securely.', 'L’accès à Trello n’a pas pu être enregistré de façon sécurisée.',
    '无法安全保存 Trello 访问权限。', 'Не удалось безопасно сохранить доступ к Trello.')],
  [/nicht erreichbar/, line('Trello cannot be reached. Check your connection and try again.', 'Trello est injoignable. Vérifiez la connexion et réessayez.',
    '无法访问 Trello。请检查网络连接后重试。', 'Trello недоступен. Проверьте подключение и повторите попытку.')],
  [/abgelaufen, widerrufen/, line('Trello access has expired, was revoked or is not allowed. Connect again.', 'L’accès à Trello a expiré, a été révoqué ou n’est pas autorisé. Reconnectez-vous.',
    'Trello 访问权限已过期、被撤销或不被允许。请重新连接。', 'Доступ к Trello истёк, отозван или не разрешён. Подключитесь снова.')],
  [/begrenzt derzeit Anfragen/, line('Trello is limiting requests right now. Try again later.', 'Trello limite les requêtes pour le moment. Réessayez plus tard.',
    'Trello 目前限制请求。请稍后重试。', 'Trello сейчас ограничивает запросы. Повторите попытку позже.')],
  [/Trello-Anfrage fehlgeschlagen \(HTTP (\d+)\)/, line('The Trello request failed (HTTP {1}).', 'La requête à Trello a échoué (HTTP {1}).', 'Trello 请求失败（HTTP {1}）。', 'Запрос к Trello не удался (HTTP {1}).')],
  [/Trello-Datei darf höchstens/, line('The Trello file may be up to 8 MiB.', 'Le fichier Trello ne doit pas dépasser 8 Mio.', 'Trello 文件不能超过 8 MiB。', 'Файл Trello не должен превышать 8 МиБ.')],
  [/größer als 8 MiB/, line('The Trello board is larger than 8 MiB and cannot be loaded this way.', 'Le tableau Trello dépasse 8 Mio et ne peut pas être chargé ainsi.',
    'Trello 看板超过 8 MiB，无法以此方式加载。', 'Доска Trello больше 8 МиБ, и загрузить её так нельзя.')],
  [/höchstens 5\.000 Karten|auf \d+ Karten begrenzt/, line('A board can have up to 5,000 cards here.', 'Un tableau peut contenir au maximum 5 000 cartes ici.', '此处每个看板最多支持 5,000 张卡片。', 'Здесь доска может содержать до 5 000 карточек.')],
  [/gültigen Trello-API-Key/, line('Enter a valid Trello API key.', 'Saisissez une clé API Trello valide.', '请输入有效的 Trello API 密钥。', 'Введите действительный ключ API Trello.')],
  [/angezeigten Token/, line('Enter the token that Trello shows you.', 'Saisissez le jeton affiché par Trello.', '请输入 Trello 显示的令牌。', 'Введите токен, который показывает Trello.')],
  [/gültiges Trello-Board wählen/, line('Choose a valid Trello board.', 'Choisissez un tableau Trello valide.', '请选择有效的 Trello 看板。', 'Выберите действительную доску Trello.')],
  [/Freigabe wurde abgelehnt/, line('Permission was declined in Trello.', 'L’autorisation a été refusée dans Trello.', '已在 Trello 中拒绝授权。', 'В Trello отказано в разрешении.')],
  [/Anmelde-Port/, line('Sign-in needs a local port that another app is using. Close that app and try again.',
    'La connexion a besoin d’un port local utilisé par une autre application. Fermez-la et réessayez.',
    '登录所需的本地端口正被其他应用占用。请关闭该应用后重试。', 'Для входа нужен локальный порт, занятый другим приложением. Закройте его и повторите попытку.')],
  [/zu lange gedauert/, line('Signing in to Trello took too long. Try again.', 'La connexion à Trello a pris trop de temps. Réessayez.', '登录 Trello 超时。请重试。', 'Вход в Trello занял слишком много времени. Повторите попытку.')],
  [/Anmeldung abgebrochen/, line('Trello sign-in was cancelled.', 'La connexion à Trello a été annulée.', '已取消登录 Trello。', 'Вход в Trello отменён.')],
  [/nicht im Browser geöffnet/, line('Trello sign-in could not be opened in the browser.', 'La connexion à Trello n’a pas pu s’ouvrir dans le navigateur.', '无法在浏览器中打开 Trello 登录页面。', 'Не удалось открыть вход в Trello в браузере.')],
  [/keinen Branchloom-Trello-Zugang/, line('Direct sign-in is unavailable in this build. Use your own API key for now.', 'La connexion directe est indisponible dans cette version. Utilisez votre propre clé API pour l’instant.',
    '此版本无法直接登录。请暂时使用自己的 API 密钥。', 'Прямой вход в этой сборке недоступен. Пока используйте собственный ключ API.')],
  [/Anmeldung läuft bereits/, line('A Trello sign-in is already in progress.', 'Une connexion à Trello est déjà en cours.', '已有一个 Trello 登录正在进行。', 'Вход в Trello уже выполняется.')],
  [/gültigen Token geliefert|Trello-Verbindung fehlgeschlagen|Trello-Rückmeldung|Konto nicht bestätigt/, line('Trello did not confirm the sign-in. Try again.', 'Trello n’a pas confirmé la connexion. Réessayez.',
    'Trello 未确认登录。请重试。', 'Trello не подтвердил вход. Повторите попытку.')],
  [/Trello(?:-Antwort| hat|-Karten konnten nicht vollständig)/, line('Trello sent incomplete or unreadable data. Try again or use the JSON export.', 'Trello a envoyé des données incomplètes ou illisibles. Réessayez ou utilisez l’export JSON.',
    'Trello 返回的数据不完整或无法读取。请重试或使用 JSON 导出文件。', 'Trello прислал неполные или нечитаемые данные. Повторите попытку или используйте экспорт JSON.')],
  [/JSON-Datei auswählen/, line('Choose the JSON file of a Trello board.', 'Choisissez le fichier JSON d’un tableau Trello.', '请选择 Trello 看板的 JSON 文件。', 'Выберите файл JSON доски Trello.')],
  [/kein gültiges JSON|einzelner Trello-Board-Export/, line('This file is not the JSON export of a single Trello board.', 'Ce fichier n’est pas l’export JSON d’un seul tableau Trello.',
    '此文件不是单个 Trello 看板的 JSON 导出文件。', 'Этот файл не является экспортом JSON одной доски Trello.')],
  [/stabile ID|Karten-ID mehrfach/, line('The export contains cards with a missing or repeated ID.', 'L’export contient des cartes dont l’identifiant manque ou se répète.',
    '导出文件中有卡片缺少 ID 或 ID 重复。', 'В экспорте есть карточки без ID или с повторяющимся ID.')],
  [/^(?:Die Trello-Datei|Das Trello-Board) hat sich seit/, line('The Trello source has changed since the preview. Check it again.', 'La source Trello a changé depuis l’aperçu. Vérifiez-la à nouveau.',
    '自预览后，Trello 来源已更改。请重新检查。', 'Источник Trello изменился после предпросмотра. Проверьте его снова.')],
  [/lokale Idee wurde seit/, line('The local idea has changed since the comparison. Check it again.', 'L’idée locale a changé depuis la comparaison. Vérifiez-la à nouveau.',
    '自比较后，本地想法已更改。请重新检查。', 'Локальная идея изменилась после сравнения. Проверьте её снова.')],
  [/Ideenbereich/, line('This category does not exist in Ideas.', 'Cette catégorie n’existe pas dans Idées.', '“想法”中没有此分类。', 'Такой категории нет в «Идеях».')],
  [/Karten(?:-IDs)? einmalig ausw|gewählte Trello-Karte kann nicht|^Diese Trello-Karte kann nicht/, line('The selection contains cards that cannot be imported. Check it again.', 'La sélection contient des cartes qui ne peuvent pas être importées. Vérifiez-la à nouveau.',
    '所选内容中有无法导入的卡片。请重新检查。', 'В выборе есть карточки, которые нельзя импортировать. Проверьте его снова.')],
  [/nicht als Idee vorgemerkt|vorgemerkte Idee/, line('The idea for this Trello card no longer exists.', 'L’idée associée à cette carte Trello n’existe plus.', '此 Trello 卡片对应的想法已不存在。', 'Идеи для этой карточки Trello больше нет.')],
  [/mindestens ein Feld/, line('Choose at least one field.', 'Choisissez au moins un champ.', '请至少选择一个字段。', 'Выберите хотя бы одно поле.')],
  [/Zielspalte gehört|Listen-Zuordnung/, line('The chosen columns do not fit this project. Choose them again.', 'Les colonnes choisies ne correspondent pas à ce projet. Choisissez-les à nouveau.',
    '所选列不属于此项目。请重新选择。', 'Выбранные столбцы не подходят к этому проекту. Выберите их снова.')],
  [/übernommene Notiz bleibt/, line('This transferred note stays unchanged as the original source.', 'Cette note déjà transférée reste inchangée comme source d’origine.', '此笔记已转移，作为原始来源保持不变。', 'Эта перенесённая заметка остаётся неизменной как исходный источник.')],
  [/langer Titel \(maximal 200/, line('The title is missing or longer than 200 characters.', 'Le titre manque ou dépasse 200 caractères.', '标题缺失或超过 200 个字符。', 'Название отсутствует или длиннее 200 символов.')],
  [/Ideentitel darf/, line('The title of an idea may have up to 160 characters.', 'Le titre d’une idée ne doit pas dépasser 160 caractères.', '想法标题不能超过 160 个字符。', 'Название идеи не должно превышать 160 символов.')],
  [/Beschreibung ist zu lang/, line('The description is longer than 30,000 characters or contains an invalid character.', 'La description dépasse 30 000 caractères ou contient un caractère non valide.', '描述超过 30,000 个字符或包含无效字符。', 'Описание длиннее 30 000 символов или содержит недопустимый символ.')],
  [/plus Quellenangaben/, line('The notes and the source details are longer than 30,000 characters together.', 'Les notes et les indications de source dépassent ensemble 30 000 caractères.', '笔记与来源信息合计超过 30,000 个字符。', 'Заметки вместе со сведениями об источнике длиннее 30 000 символов.')],
  [/Höchstens 12 Labels/, line('A card can have up to 12 labels.', 'Une carte peut avoir au maximum 12 étiquettes.', '每张卡片最多 12 个标签。', 'У карточки может быть до 12 меток.')],
  [/Labels müssen/, line('Labels need 1 to 32 characters without commas.', 'Les étiquettes doivent compter de 1 à 32 caractères, sans virgule.', '标签须为 1–32 个字符，且不含逗号。', 'Метки должны содержать от 1 до 32 символов без запятых.')],
  [/Idee in diesem Projekt nicht gefunden/, line('This idea no longer exists in this project.', 'Cette idée n’existe plus dans ce projet.', '此项目中已没有这个想法。', 'Этой идеи больше нет в проекте.')],
  [/Idee oder Quelle hat sich|Ungültige Vergleichsquelle/, line('The idea or its source has changed since the preview. Check again.', 'L’idée ou sa source a changé depuis l’aperçu. Vérifiez à nouveau.', '自预览后，想法或其来源已更改。请重新检查。', 'Идея или её источник изменились после предпросмотра. Проверьте снова.')],
  [/bereits verknüpft|einer anderen Idee zugeordnet/, line('This entry is already linked to an idea.', 'Cet élément est déjà associé à une idée.', '此条目已关联到一个想法。', 'Эта запись уже связана с идеей.')],
  [/wurde aufgeteilt/, line('This source was split. Undo the split on the original note.', 'Cette source a été divisée. Annulez la division sur la note d’origine.', '此来源已拆分。请在原始笔记上撤销拆分。', 'Этот источник разделён. Отмените разделение в исходной заметке.')],
  [/Verknüpfung auf dieser Idee/, line('This idea no longer has that link.', 'Cette idée n’a plus cette association.', '此想法已没有该关联。', 'У этой идеи больше нет такой связи.')],
  [/zwei bis sechs/, line('Choose two to six different saved ideas.', 'Choisissez de deux à six idées enregistrées différentes.', '请选择两到六个不同的已保存想法。', 'Выберите от двух до шести разных сохранённых идей.')],
  [/fehlende oder bereits übernommene/, line('The selection contains an idea that is missing or already transferred. Choose again.', 'La sélection contient une idée absente ou déjà transférée. Choisissez à nouveau.',
    '所选内容中有已不存在或已转移的想法。请重新选择。', 'В выборе есть отсутствующая или уже перенесённая идея. Выберите снова.')],
  [/gemeinsames Gespräch zu lang/, line('The selected notes are too long for a joint discussion. Choose fewer.', 'Les notes choisies sont trop longues pour une discussion commune. Choisissez-en moins.', '所选笔记太长，无法联合讨论。请减少选择。', 'Выбранные заметки слишком длинные для общего обсуждения. Выберите меньше.')],
  [/ausgewählten Ideen vor dem Gespräch/, line('Review the selected ideas before the discussion.', 'Vérifiez les idées choisies avant la discussion.', '讨论前请先检查所选想法。', 'Проверьте выбранные идеи перед обсуждением.')],
  [/ausgewählte Idee hat sich|Quelle hat sich seit dem Gespräch/, line('A selected idea has changed in the meantime. Review the selection again.', 'Une idée choisie a changé entre-temps. Vérifiez à nouveau la sélection.', '所选想法在此期间已更改。请重新检查选择。', 'Выбранная идея за это время изменилась. Проверьте выбор снова.')],
  [/Quellen vor dem Speichern|aktuelle Übernahmevorschau|Entwurf oder Quellen haben sich/, line('The draft or its sources have changed. Review the draft again before saving.', 'Le brouillon ou ses sources ont changé. Vérifiez à nouveau le brouillon avant d’enregistrer.', '草稿或其来源已更改。保存前请重新检查草稿。', 'Черновик или его источники изменились. Проверьте черновик снова перед сохранением.')],
];

const unknown = line('This step did not work: {1}', 'Cette étape n’a pas fonctionné : {1}', '此步骤未成功：{1}', 'Этот шаг не удался: {1}');

/** The plain core message, without the technical prefix Electron adds. */
export function coreMessage(reason: unknown): string {
  return (reason instanceof Error ? reason.message : String(reason)).replace(/^Error invoking remote method .*?Error: /, '');
}

export function ideaToolProblem(reason: unknown, language: LanguagePreference): string {
  const message = coreMessage(reason);
  if (language !== 'de') for (const [pattern, texts] of known) {
    const match = pattern.exec(message);
    if (match) return texts[language].replace('{1}', () => match[1] ?? '');
  }
  const shown = shownFailure(language, message);
  return language === 'de' || shown !== message ? shown : unknown[language].replace('{1}', () => message);
}
