import type { Phrases } from '../phrase-book';

/** Why a card cannot work in Roblox Studio right now. Keep the German wording in step with src/main/roblox-studio.ts. */
export const studioMessages = {
  'In Roblox Studio arbeitet gerade „{0}“.': ['“{0}” is working in Roblox Studio right now.', '« {0} » travaille actuellement dans Roblox Studio.', '“{0}”正在 Roblox Studio 中工作。', 'Сейчас в Roblox Studio работает «{0}».'],
  'In Roblox Studio arbeitet gerade eine andere Karte.': ['Another card is working in Roblox Studio right now.', 'Une autre carte travaille actuellement dans Roblox Studio.', '另一张卡片正在 Roblox Studio 中工作。', 'Сейчас в Roblox Studio работает другая карточка.'],
  'Die Verbindung zu Roblox Studio wird geprüft.': ['The connection to Roblox Studio is being checked.', 'La connexion à Roblox Studio est en cours de vérification.', '正在检查与 Roblox Studio 的连接。', 'Проверяется соединение с Roblox Studio.'],
  'Roblox Studio gibt es nur für Windows und macOS.': ['Roblox Studio is only available for Windows and macOS.', 'Roblox Studio n’existe que pour Windows et macOS.', 'Roblox Studio 仅适用于 Windows 和 macOS。', 'Roblox Studio есть только для Windows и macOS.'],
  'Roblox Studio ist auf diesem Computer nicht installiert.': ['Roblox Studio is not installed on this computer.', 'Roblox Studio n’est pas installé sur cet ordinateur.', '这台电脑上未安装 Roblox Studio。', 'Roblox Studio не установлена на этом компьютере.'],
  'Öffne „{0}“ in Roblox Studio und schalte dort die MCP-Verbindung ein.': ['Open “{0}” in Roblox Studio and turn on the MCP connection there.', 'Ouvrez « {0} » dans Roblox Studio et activez-y la connexion MCP.', '请在 Roblox Studio 中打开“{0}”并启用 MCP 连接。', 'Откройте «{0}» в Roblox Studio и включите там подключение MCP.'],
  '„{0}“ ist in Roblox Studio nicht offen.': ['“{0}” is not open in Roblox Studio.', '« {0} » n’est pas ouvert dans Roblox Studio.', '“{0}”未在 Roblox Studio 中打开。', '«{0}» не открыта в Roblox Studio.'],
  '„{0}“ ist in Roblox Studio zweimal offen. Schließe eines der Fenster.': ['“{0}” is open twice in Roblox Studio. Close one of the windows.', '« {0} » est ouvert deux fois dans Roblox Studio. Fermez l’une des fenêtres.', '“{0}”在 Roblox Studio 中打开了两次。请关闭其中一个窗口。', '«{0}» открыта в Roblox Studio дважды. Закройте одно из окон.'],
  'In Roblox Studio läuft gerade das Spiel. Beende es, damit die Karte starten kann.': ['The game is running in Roblox Studio. Stop it so that the card can start.', 'Le jeu est en cours d’exécution dans Roblox Studio. Arrêtez-le pour que la carte puisse démarrer.', '游戏正在 Roblox Studio 中运行。请停止它，以便卡片启动。', 'В Roblox Studio сейчас запущена игра. Остановите её, чтобы карточка могла начать.'],
  'Für dieses Projekt ist kein Spiel in Roblox Studio gewählt.': ['No game in Roblox Studio is chosen for this project.', 'Aucun jeu Roblox Studio n’est choisi pour ce projet.', '尚未为此项目选择 Roblox Studio 中的游戏。', 'Для этого проекта не выбрана игра в Roblox Studio.'],
} satisfies Phrases;
