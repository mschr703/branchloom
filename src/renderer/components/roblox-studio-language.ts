import { phraseBook } from '../phrase-book';
import { studioMessages } from './studio-message-language';

export const robloxStudioPhrases = phraseBook({
  ...studioMessages,
  'Karten mit Claude Code bauen direkt in deinem offenen Spiel, eine nach der anderen.': ['Cards with Claude Code build right in your open game, one after another.', 'Les cartes avec Claude Code travaillent directement dans votre jeu ouvert, l’une après l’autre.', '使用 Claude Code 的卡片会直接在你打开的游戏中依次工作。', 'Карточки с Claude Code работают прямо в открытой игре, одна за другой.'],
  'Spiel': ['Game', 'Jeu', '游戏', 'Игра'],
  'Nicht verwenden': ['Do not use', 'Ne pas utiliser', '不使用', 'Не использовать'],
  '{0} (erst speichern)': ['{0} (save it first)', '{0} (à enregistrer d’abord)', '{0}（请先保存）', '{0} (сначала сохраните)'],
  'Erneut suchen': ['Search again', 'Rechercher à nouveau', '重新查找', 'Искать снова'],
  'Dafür braucht Claude Code oben „Dateien und Befehle“.': ['For this, Claude Code needs “Files and commands” above.', 'Pour cela, Claude Code a besoin de « Fichiers et commandes » ci-dessus.', '为此，Claude Code 需要上方的“文件和命令”。', 'Для этого Claude Code нужен доступ «Файлы и команды» выше.'],
  'Wähle das Spiel, in dem die Karten arbeiten.': ['Choose the game the cards work in.', 'Choisissez le jeu dans lequel les cartes travaillent.', '选择卡片要在其中工作的游戏。', 'Выберите игру, в которой работают карточки.'],
  'Speichere dein Spiel in Studio zuerst, bei Roblox oder als Datei. Nur dann gibt es eine Fassung zum Zurückholen.': ['First save your game in Studio, at Roblox or as a file. Only then is there a version to go back to.', 'Enregistrez d’abord votre jeu dans Studio, sur Roblox ou dans un fichier. C’est la seule façon d’avoir une version à restaurer.', '请先在 Studio 中保存游戏，可保存到 Roblox 或本地文件。只有这样才有可恢复的版本。', 'Сначала сохраните игру в Studio, в Roblox или в файл. Только тогда будет версия, к которой можно вернуться.'],
  'Öffne dein Spiel in Roblox Studio. Schalte dort unter Assistent, „…“, Einstellungen, MCP-Server „Studio als MCP-Server aktivieren“ ein.': ['Open your game in Roblox Studio. There, turn on “Enable Studio as MCP server” under Assistant, “…”, Settings, MCP Servers.', 'Ouvrez votre jeu dans Roblox Studio. Dans l’assistant, ouvrez « … », puis les paramètres, et activez Studio comme serveur MCP.', '请在 Roblox Studio 中打开你的游戏，然后在助手的“…”菜单中进入设置，将 Studio 启用为 MCP 服务器。', 'Откройте игру в Roblox Studio. В ассистенте откройте «…», затем настройки и включите Studio как сервер MCP.'],
  'Verbunden. Du siehst in Studio live, was der Agent baut.': ['Connected. You see live in Studio what the agent builds.', 'Connecté. Vous voyez en direct dans Studio ce que l’agent construit.', '已连接。你可以在 Studio 中实时看到智能体构建的内容。', 'Подключено. В Studio видно вживую, что строит агент.'],
  'Die Verbindung wird geprüft …': ['Checking the connection …', 'Vérification de la connexion…', '正在检查连接…', 'Проверка соединения…'],
  'Dieses Spiel ist in Studio nicht offen. Karten warten, bis du es öffnest.': ['This game is not open in Studio. Cards wait until you open it.', 'Ce jeu n’est pas ouvert dans Studio. Les cartes attendent que vous l’ouvriez.', '此游戏未在 Studio 中打开。卡片会等到你打开它。', 'Эта игра не открыта в Studio. Карточки ждут, пока вы её откроете.'],
  'Dieses Spiel ist in Studio zweimal offen. Schließe eines der Fenster.': ['This game is open twice in Studio. Close one of the windows.', 'Ce jeu est ouvert deux fois dans Studio. Fermez l’une des fenêtres.', '此游戏在 Studio 中打开了两次。请关闭其中一个窗口。', 'Эта игра открыта в Studio дважды. Закройте одно из окон.'],
  'In Studio läuft gerade das Testspiel. Karten warten, bis es beendet ist.': ['The play test is running in Studio. Cards wait until it has ended.', 'Le test de jeu est en cours dans Studio. Les cartes attendent qu’il soit terminé.', 'Studio 中正在进行试玩。卡片会等到试玩结束。', 'В Studio идёт тестовая игра. Карточки ждут её окончания.'],
  'Gerade arbeitet eine Karte in Studio.': ['A card is working in Studio right now.', 'Une carte travaille actuellement dans Studio.', '有一张卡片正在 Studio 中工作。', 'Сейчас в Studio работает карточка.'],
  'Gespeichert': ['Saved', 'Enregistré', '已保存', 'Сохранено'],
  'In Roblox Studio arbeiten': ['Work in Roblox Studio', 'Travailler dans Roblox Studio', '在 Roblox Studio 中工作', 'Работать в Roblox Studio'],
  'Ohne Haken läuft die Karte neben anderen und ändert nichts im Spiel.': ['Without the check mark, the card runs beside others and changes nothing in the game.', 'Sans la coche, la carte s’exécute en parallèle des autres et ne change rien au jeu.', '取消勾选后，该卡片会与其他卡片并行运行，并且不会更改游戏。', 'Без галочки карточка работает параллельно с другими и ничего не меняет в игре.'],
});
