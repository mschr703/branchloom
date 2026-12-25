import { failureText } from './failure-text';
import type { LanguagePreference } from './language';
import { coreFailure } from './phrase-book';

const texts = {
  de: {
    start: 'Der Agent ist nicht gestartet.', resume: 'Der Lauf geht nicht weiter.', join: ' ',
    choose: 'Wähle zuerst einen Agenten für die Karte oder ihre Spalte.',
    disabled: 'Das Agentenprofil „{0}“ ist ausgeschaltet. Schalte es unter „Agenten“ wieder ein oder wähle ein anderes.',
    running: 'An dieser Karte läuft schon ein Agent. Warte, bis er fertig ist, oder stoppe ihn zuerst.',
    program: 'Das Programm „{0}“ wurde auf diesem Gerät nicht gefunden. Installiere es oder trage unter „Agenten“ den richtigen Pfad ein.',
    missing: 'Das Programm oder der Projektordner fehlt. Prüfe den Pfad unter „Agenten“ und ob der Projektordner noch da ist.',
    refused: 'Dieses Gerät lässt das Programm des Agenten nicht starten. Prüfe die Rechte an der Datei und den Virenschutz.',
    long: 'Der Auftrag ist für den Start auf diesem Gerät zu lang. Kürze Beschreibung, eigenen Text oder Kriterien.',
  },
  en: {
    start: 'The agent did not start.', resume: 'The run did not continue.', join: ' ',
    choose: 'First choose an agent for the card or its column.',
    disabled: 'The agent profile “{0}” is switched off. Switch it on again under “Agents” or choose another one.',
    running: 'An agent is already working on this card. Wait until it has finished, or stop it first.',
    program: 'The program “{0}” was not found on this device. Install it or enter the correct path under “Agents”.',
    missing: 'The program or the project folder is missing. Check the path under “Agents” and whether the project folder is still there.',
    refused: 'This device does not let the agent’s program start. Check the permissions of the file and your virus protection.',
    long: 'The task is too long to start on this device. Shorten the description, your own text or the criteria.',
  },
  fr: {
    start: 'L’agent n’a pas démarré.', resume: 'L’exécution n’a pas repris.', join: ' ',
    choose: 'Choisissez d’abord un agent pour la carte ou sa colonne.',
    disabled: 'Le profil d’agent « {0} » est désactivé. Réactivez-le sous « Agents » ou choisissez-en un autre.',
    running: 'Un agent travaille déjà sur cette carte. Attendez qu’il ait terminé ou arrêtez-le d’abord.',
    program: 'Le programme « {0} » est introuvable sur cet appareil. Installez-le ou indiquez le bon chemin sous « Agents ».',
    missing: 'Le programme ou le dossier du projet est introuvable. Vérifiez le chemin sous « Agents » et la présence du dossier du projet.',
    refused: 'Cet appareil empêche le programme de l’agent de démarrer. Vérifiez les droits du fichier et votre antivirus.',
    long: 'Les consignes sont trop longues pour un lancement sur cet appareil. Raccourcissez la description, votre propre texte ou les critères.',
  },
  'zh-CN': {
    start: '智能体未启动。', resume: '运行未能继续。', join: '',
    choose: '请先为卡片或其所在列选择智能体。',
    disabled: '智能体配置“{0}”已停用。请在“智能体”中重新启用，或选择其他配置。',
    running: '已有智能体在处理此卡片。请等待其完成，或先将其停止。',
    program: '在此设备上找不到程序“{0}”。请安装该程序，或在“智能体”中填写正确的路径。',
    missing: '找不到程序或项目文件夹。请检查“智能体”中的路径，并确认项目文件夹仍然存在。',
    refused: '此设备不允许启动智能体程序。请检查文件权限和杀毒软件。',
    long: '任务内容过长，无法在此设备上启动。请缩短描述、你自己写的内容或验收标准。',
  },
  ru: {
    start: 'Агент не запустился.', resume: 'Запуск не продолжился.', join: ' ',
    choose: 'Сначала выберите агента для карточки или её столбца.',
    disabled: 'Профиль агента «{0}» выключен. Включите его в разделе «Агенты» или выберите другой.',
    running: 'Над этой карточкой уже работает агент. Дождитесь, пока он закончит, или сначала остановите его.',
    program: 'Программа «{0}» не найдена на этом устройстве. Установите её или укажите правильный путь в разделе «Агенты».',
    missing: 'Не найдена программа или папка проекта. Проверьте путь в разделе «Агенты» и наличие папки проекта.',
    refused: 'Устройство не даёт запустить программу агента. Проверьте права на файл и антивирус.',
    long: 'Задание слишком длинное для запуска на этом устройстве. Сократите описание, ваш текст или критерии.',
  },
} satisfies Record<LanguagePreference, Record<string, string>>;

type Known = Exclude<keyof typeof texts.de, 'start' | 'resume' | 'join'>;
/** What the starter reports today, and the operating system behind it. Windows only names a number. */
const known: [RegExp, Known][] = [
  [/^Choose an agent for this card or column$/u, 'choose'],
  [/^(.+) is disabled$/u, 'disabled'],
  [/^An agent is already running for this card$/u, 'running'],
  [/^Agent executable or supported Node shim not found: (.+)$/u, 'program'],
  [/\bENOENT\b|^File not found: |^Cannot create process, error code: (?:2|3|267)$/u, 'missing'],
  [/\b(?:E2BIG|ENAMETOOLONG)\b|^Cannot create process, error code: 206$/u, 'long'],
  [/\b(?:EACCES|EPERM)\b|^Cannot create process, error code: (?:5|225|740|1260)$/u, 'refused'],
];
const titles: Record<string, 'start' | 'resume'> = { startSession: 'start', startWhenFree: 'start', startAgentHandoff: 'start', startManagerCard: 'start', resumeCodexSession: 'resume' };

/** Why an agent did not start, in words that say what helps. */
export function startReason(report: string, language: LanguagePreference): string {
  for (const [pattern, key] of known) {
    const match = pattern.exec(report);
    if (match) return texts[language][key].replace('{0}', () => match[1] ?? '');
  }
  return coreFailure(language, report) ?? report;
}

/** Says what did not work and what helps. Only the calls that start an agent get a sentence in
 * front and known reasons replaced. Everything else keeps its own words without the technical wrapper,
 * translated where the main process only knows them in English. */
export function failureMessage(reason: unknown, language: LanguagePreference): string {
  const report = failureText(reason);
  const action = /^Error invoking remote method 'studio:(\w+)'/u.exec(reason instanceof Error ? reason.message : '')?.[1];
  const title = action && Object.hasOwn(titles, action) ? titles[action] : undefined;
  if (!title) return coreFailure(language, report) ?? report;
  const text = texts[language];
  return `${text[title]}${text.join}${startReason(report, language)}`;
}
