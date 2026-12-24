import { profileRights, type ProfileRights } from '../../shared/agent-run-rights';
import type { AgentPreset } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';

const phrases = phraseBook({
  'Automatische Läufe': ['Automatic runs', 'Exécutions automatiques', '自动运行', 'Автоматические запуски'],
  'Gilt in Workflows, in der Warteschlange und bei Teamkarten.': ['Applies in workflows, in the queue and to team cards.', 'Valable dans les workflows, dans la file et pour les cartes d’équipe.', '适用于工作流、队列和团队卡片。', 'Действует в процессах, в очереди и для карточек команды.'],
  'Ändert Dateien im Projektordner und startet dort Befehle, zum Beispiel Tests. Alles Weitere prüft Codex selbst. Vollen Zugriff schaltest du nur in den Projekteinstellungen ein.': [
    'Changes files in the project folder and runs commands there, for example tests. Codex checks everything else itself. You turn on full access only in the project settings.',
    'Modifie des fichiers dans le dossier du projet et y lance des commandes, par exemple des tests. Codex vérifie lui-même tout le reste. L’accès complet s’active uniquement dans les réglages du projet.',
    '可更改项目文件夹中的文件，并在其中运行命令，例如测试。其他操作由 Codex 自行检查。完全访问只能在项目设置中开启。',
    'Меняет файлы в папке проекта и запускает там команды, например тесты. Всё остальное Codex проверяет сам. Полный доступ включается только в настройках проекта.'],
  'Ändert nur Dateien im Projektordner. Andere Befehle, zum Beispiel Tests, laufen nur, wenn du sie in Claude Code freigegeben hast.': [
    'Only changes files in the project folder. Other commands, for example tests, only run if you have allowed them in Claude Code.',
    'Modifie uniquement des fichiers dans le dossier du projet. Les autres commandes, par exemple les tests, ne s’exécutent que si vous les avez autorisées dans Claude Code.',
    '只更改项目文件夹中的文件。其他命令（例如测试）只有在你已在 Claude Code 中允许时才会运行。',
    'Меняет только файлы в папке проекта. Другие команды, например тесты, запускаются, только если вы разрешили их в Claude Code.'],
  'Ändert Dateien im Projektordner und führt dort Befehle aus, zum Beispiel Tests. Claude Code prüft Befehle vorher selbst. Push und Veröffentlichen sind gesperrt.': [
    'Changes files in the project folder and runs commands there, for example tests. Claude Code checks commands itself first. Pushing and publishing are blocked.',
    'Modifie des fichiers dans le dossier du projet et y exécute des commandes, par exemple des tests. Claude Code vérifie d’abord lui-même les commandes. Le push et la publication sont bloqués.',
    '可更改项目文件夹中的文件，并在其中运行命令，例如测试。Claude Code 会先自行检查命令。推送和发布被禁止。',
    'Меняет файлы в папке проекта и выполняет там команды, например тесты. Claude Code сначала сам проверяет команды. Push и публикация запрещены.'],
  'Ändert Dateien im Projektordner. Ob es dort auch Befehle ausführt, zum Beispiel Tests, legst du je Projekt fest.': [
    'Changes files in the project folder. For each project you decide whether it also runs commands there, for example tests.',
    'Modifie des fichiers dans le dossier du projet. Vous décidez pour chaque projet s’il y exécute aussi des commandes, par exemple des tests.',
    '可更改项目文件夹中的文件。是否也在其中运行命令（例如测试），由你为每个项目决定。',
    'Меняет файлы в папке проекта. Для каждого проекта вы решаете, выполняет ли он там и команды, например тесты.'],
  'Nutzt den Modus „{0}“ aus diesem Profil.': ['Uses the mode “{0}” from this profile.', 'Utilise le mode « {0} » de ce profil.', '使用此配置中的模式“{0}”。', 'Использует режим «{0}» из этого профиля.'],
  'Startet nicht, weil {0} mehr als den Projektordner freigibt. Entferne das Argument.': [
    'Does not start because {0} opens more than the project folder. Remove the argument.',
    'Ne démarre pas, car {0} donne accès à plus que le dossier du projet. Supprimez cet argument.',
    '不会启动，因为 {0} 开放的范围超出项目文件夹。请删除该参数。',
    'Не запускается, потому что {0} открывает больше, чем папку проекта. Удалите этот аргумент.'],
  'Branchloom setzt hier keine Rechte. Es gilt, was im Programm selbst eingestellt ist.': [
    'Branchloom sets no permissions here. The settings of the program itself apply.',
    'Branchloom ne définit aucun droit ici. Les réglages du programme lui-même s’appliquent.',
    'Branchloom 不在此设置权限，以程序自身的设置为准。',
    'Branchloom не задаёт здесь права. Действуют настройки самой программы.'],
  'Automatisch: Dateien und Befehle im Projekt': ['Automatic runs: files and commands in the project', 'Exécutions automatiques : fichiers et commandes du projet', '自动运行：项目中的文件和命令', 'Автозапуск: файлы и команды в проекте'],
  'Automatisch: nur Dateien im Projekt': ['Automatic runs: only files in the project', 'Exécutions automatiques : seulement les fichiers du projet', '自动运行：仅项目中的文件', 'Автозапуск: только файлы в проекте'],
  'Automatisch: Dateien, Befehle je nach Projekt': ['Automatic runs: files, commands depending on the project', 'Exécutions automatiques : fichiers, commandes selon le projet', '自动运行：文件，命令取决于项目', 'Автозапуск: файлы, команды зависят от проекта'],
  'Automatisch: Modus „{0}“': ['Automatic runs: mode “{0}”', 'Exécutions automatiques : mode « {0} »', '自动运行：模式“{0}”', 'Автозапуск: режим «{0}»'],
  'Startet nicht automatisch': ['Does not start automatically', 'Ne démarre pas automatiquement', '不会自动启动', 'Не запускается автоматически'],
  'Automatisch: Rechte legt das Programm fest': ['Automatic runs: the program decides', 'Exécutions automatiques : le programme décide', '自动运行：由程序决定权限', 'Автозапуск: права определяет программа'],
});

/** What an automatic run may do, in full sentences. */
export function runRightsText(language: LanguagePreference, rights: ProfileRights): string {
  const t = phrases.speak(language);
  switch (rights.type) {
    case 'sandbox': return t('Ändert Dateien im Projektordner und startet dort Befehle, zum Beispiel Tests. Alles Weitere prüft Codex selbst. Vollen Zugriff schaltest du nur in den Projekteinstellungen ein.');
    case 'files': return t('Ändert nur Dateien im Projektordner. Andere Befehle, zum Beispiel Tests, laufen nur, wenn du sie in Claude Code freigegeben hast.');
    case 'commands': return t('Ändert Dateien im Projektordner und führt dort Befehle aus, zum Beispiel Tests. Claude Code prüft Befehle vorher selbst. Push und Veröffentlichen sind gesperrt.');
    case 'project': return t('Ändert Dateien im Projektordner. Ob es dort auch Befehle ausführt, zum Beispiel Tests, legst du je Projekt fest.');
    case 'mode': return t('Nutzt den Modus „{0}“ aus diesem Profil.', rights.mode);
    case 'refused': return t('Startet nicht, weil {0} mehr als den Projektordner freigibt. Entferne das Argument.', rights.argument);
    case 'program': return t('Branchloom setzt hier keine Rechte. Es gilt, was im Programm selbst eingestellt ist.');
  }
}

/** The same in a few words, for a list of profiles. */
export function runRightsLine(language: LanguagePreference, rights: ProfileRights): string {
  const t = phrases.speak(language);
  switch (rights.type) {
    case 'sandbox': case 'commands': return t('Automatisch: Dateien und Befehle im Projekt');
    case 'project': return t('Automatisch: Dateien, Befehle je nach Projekt');
    case 'files': return t('Automatisch: nur Dateien im Projekt');
    case 'mode': return t('Automatisch: Modus „{0}“', rights.mode);
    case 'refused': return t('Startet nicht automatisch');
    case 'program': return t('Automatisch: Rechte legt das Programm fest');
  }
}

/** Heading, rights and where they apply, for the profile itself. */
export function profileRunRights(language: LanguagePreference, profile: Pick<AgentPreset, 'kind' | 'args'>) {
  const t = phrases.speak(language);
  return { title: t('Automatische Läufe'), text: runRightsText(language, profileRights(profile)), scope: t('Gilt in Workflows, in der Warteschlange und bei Teamkarten.') };
}
