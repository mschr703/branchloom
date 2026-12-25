import type { LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';

export const setupHintPhrases = phraseBook({
  'Claude Code ist nicht angemeldet': ['Claude Code is not signed in', 'Claude Code n’est pas connecté', 'Claude Code 尚未登录', 'Вход в Claude Code не выполнен'],
  'Der letzte Agent konnte deshalb nicht arbeiten. Unter „Agenten“ steht, wie du dich anmeldest.': ['That is why the last agent could not work. “Agents” shows how to sign in.', 'Le dernier agent n’a donc pas pu travailler. « Agents » explique comment se connecter.', '因此上一个智能体无法工作。“智能体”页面说明了如何登录。', 'Поэтому последний агент не смог работать. В разделе «Агенты» показано, как войти.'],
  'Agenten öffnen': ['Open agents', 'Ouvrir les agents', '打开智能体', 'Открыть агентов'],
  'Dein Projektordner hat kein gemeinsames Repository': ['Your project folder has no shared repository', 'Ton dossier de projet n’a pas de dépôt partagé', '你的项目文件夹没有共享仓库', 'У папки проекта нет общего репозитория'],
  'Was du übernimmst, kommt so nicht bei deinem Team an. Veröffentliche den Ordner zum Beispiel mit GitHub Desktop.': ['What you adopt does not reach your team this way. Publish the folder, for example with GitHub Desktop.', 'Ce que tu reprends n’arrive pas chez ton équipe. Publie le dossier, par exemple avec GitHub Desktop.', '你采纳的内容无法送达团队。请发布该文件夹，例如使用 GitHub Desktop。', 'То, что ты принимаешь, не доходит до команды. Опубликуй папку, например через GitHub Desktop.'],
  'Team öffnen': ['Open team', 'Ouvrir l’équipe', '打开团队', 'Открыть команду'],
  'Roblox Studio ist hier noch nicht verbunden': ['Roblox Studio is not connected here yet', 'Roblox Studio n’est pas encore relié ici', '此处尚未连接 Roblox Studio', 'Roblox Studio здесь ещё не подключена'],
  '{0} Karten nennen Roblox.': ['{0} cards mention Roblox.', '{0} cartes mentionnent Roblox.', '有 {0} 张卡片提到 Roblox。', 'Roblox упоминается в {0} {0|карточке|карточках|карточках}.'],
  'Der Projektname nennt Roblox.': ['The project name mentions Roblox.', 'Le nom du projet mentionne Roblox.', '项目名称提到 Roblox。', 'Roblox упоминается в названии проекта.'],
  'In deinem Projektordner liegt ein Roblox-Spiel.': ['Your project folder holds a Roblox game.', 'Ton dossier de projet contient un jeu Roblox.', '你的项目文件夹中有一个 Roblox 游戏。', 'В папке проекта лежит игра Roblox.'],
  'Ohne Studio ändern Agenten nur Dateien und können das Spiel nicht selbst testen.': ['Without Studio, agents only change files and cannot test the game themselves.', 'Sans Studio, les agents ne modifient que des fichiers et ne peuvent pas tester le jeu eux-mêmes.', '没有 Studio，智能体只能修改文件，无法自行测试游戏。', 'Без Studio агенты только меняют файлы и не могут сами проверить игру.'],
  'Claude Code testet hier noch nichts selbst': ['Claude Code does not test anything itself here yet', 'Claude Code ne teste encore rien lui-même ici', 'Claude Code 在此处还不会自行测试', 'Claude Code здесь пока ничего не проверяет сам'],
  'In Teamprojekten erlaubst du Befehle auf deinem Computer selbst. Bis dahin ändert dein Agent nur Dateien.': ['In team projects you allow commands on your computer yourself. Until then your agent only changes files.', 'Dans les projets d’équipe, tu autorises toi-même les commandes sur ton ordinateur. D’ici là, ton agent ne modifie que des fichiers.', '在团队项目中，由你自己允许在你的电脑上执行命令。在此之前，你的智能体只会修改文件。', 'В командных проектах ты сам разрешаешь команды на своём компьютере. До этого агент только меняет файлы.'],
  'Zur Einstellung': ['Go to setting', 'Voir le réglage', '前往设置', 'К настройке'],
  'Nicht mehr hinweisen': ['Don’t mention again', 'Ne plus le signaler', '不再提示', 'Больше не напоминать'],
  'Nur du siehst das.': ['Only you see this.', 'Toi seul vois ceci.', '只有你能看到。', 'Это видишь только ты.'],
  'Fehlt auf diesem Gerät eine nötige Einstellung, geht auch das mit.': ['If this device lacks a needed setting, that is sent along too.', 'S’il manque un réglage nécessaire sur cet appareil, cette information est aussi transmise.', '如果此设备缺少必要的设置，也会一并发送这一信息。', 'Если на этом устройстве не хватает нужной настройки, передаётся и это.'],
});

/** What the manager sends along to the provider of its agent, next to the cards. */
export const settingNote = (language: LanguagePreference) => setupHintPhrases.speak(language)('Fehlt auf diesem Gerät eine nötige Einstellung, geht auch das mit.');
