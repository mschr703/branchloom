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
    long: 'Auftrag und Kontext sind zusammen länger als 30.000 Zeichen. Kürze den Auftrag oder lass einen Teil des Kontexts weg.',
    missing: 'Das Programm oder der Projektordner fehlt. Prüfe den Pfad unter „Agenten“ und ob der Projektordner noch da ist.',
    refused: 'Dieses Gerät lässt das Programm des Agenten nicht starten. Prüfe die Rechte an der Datei und den Virenschutz.',
  },
  en: {
    start: 'The agent did not start.', resume: 'The run did not continue.', join: ' ',
    choose: 'First choose an agent for the card or its column.',
    disabled: 'The agent profile “{0}” is switched off. Switch it on again under “Agents” or choose another one.',
    running: 'An agent is already working on this card. Wait until it has finished, or stop it first.',
    program: 'The program “{0}” was not found on this device. Install it or enter the correct path under “Agents”.',
    long: 'The task and its context are longer than 30,000 characters together. Shorten the task or leave out some of the context.',
    missing: 'The program or the project folder is missing. Check the path under “Agents” and whether the project folder is still there.',
    refused: 'This device does not let the agent’s program start. Check the permissions of the file and your virus protection.',
  },
  fr: {
    start: 'L’agent n’a pas démarré.', resume: 'L’exécution n’a pas repris.', join: ' ',
    choose: 'Choisissez d’abord un agent pour la carte ou sa colonne.',
    disabled: 'Le profil d’agent « {0} » est désactivé. Réactivez-le sous « Agents » ou choisissez-en un autre.',
    running: 'Un agent travaille déjà sur cette carte. Attendez qu’il ait terminé ou arrêtez-le d’abord.',
    program: 'Le programme « {0} » est introuvable sur cet appareil. Installez-le ou indiquez le bon chemin sous « Agents ».',
    long: 'La demande et son contexte dépassent ensemble 30 000 caractères. Raccourcissez la demande ou retirez une partie du contexte.',
    missing: 'Le programme ou le dossier du projet est introuvable. Vérifiez le chemin sous « Agents » et la présence du dossier du projet.',
    refused: 'Cet appareil empêche le programme de l’agent de démarrer. Vérifiez les droits du fichier et votre antivirus.',
  },
  'zh-CN': {
    start: '智能体未启动。', resume: '运行未能继续。', join: '',
    choose: '请先为卡片或其所在列选择智能体。',
    disabled: '智能体配置“{0}”已停用。请在“智能体”中重新启用，或选择其他配置。',
    running: '已有智能体在处理此卡片。请等待其完成，或先将其停止。',
    program: '在此设备上找不到程序“{0}”。请安装该程序，或在“智能体”中填写正确的路径。',
    long: '任务与上下文合计超过 30,000 个字符。请缩短任务，或减少部分上下文。',
    missing: '找不到程序或项目文件夹。请检查“智能体”中的路径，并确认项目文件夹仍然存在。',
    refused: '此设备不允许启动智能体程序。请检查文件权限和杀毒软件。',
  },
  ru: {
    start: 'Агент не запустился.', resume: 'Запуск не продолжился.', join: ' ',
    choose: 'Сначала выберите агента для карточки или её столбца.',
    disabled: 'Профиль агента «{0}» выключен. Включите его в разделе «Агенты» или выберите другой.',
    running: 'Над этой карточкой уже работает агент. Дождитесь, пока он закончит, или сначала остановите его.',
    program: 'Программа «{0}» не найдена на этом устройстве. Установите её или укажите правильный путь в разделе «Агенты».',
    long: 'Задание вместе с контекстом длиннее 30 000 символов. Сократите задание или уберите часть контекста.',
    missing: 'Не найдена программа или папка проекта. Проверьте путь в разделе «Агенты» и наличие папки проекта.',
    refused: 'Устройство не даёт запустить программу агента. Проверьте права на файл и антивирус.',
  },
} satisfies Record<LanguagePreference, Record<string, string>>;

type Known = Exclude<keyof typeof texts.de, 'start' | 'resume' | 'join'>;
/** What the starter reports today, and the operating system behind it. Windows only names a number. */
const known: [RegExp, Known][] = [
  [/^Choose an agent for this card or column$/u, 'choose'],
  [/^(.+) is disabled$/u, 'disabled'],
  [/^An agent is already running for this card$/u, 'running'],
  [/^Agent executable or supported Node shim not found: (.+)$/u, 'program'],
  [/^Agent prompt exceeds 30000 characters$/u, 'long'],
  [/\bENOENT\b|^File not found: |^Cannot create process, error code: (?:2|3|267)$/u, 'missing'],
  [/\b(?:EACCES|EPERM)\b|^Cannot create process, error code: (?:5|225|740|1260)$/u, 'refused'],
];
const titles: Record<string, 'start' | 'resume'> = { startSession: 'start', startAgentHandoff: 'start', resumeCodexSession: 'resume' };

/** Says what did not work and what helps. Only the three calls that start an agent get a sentence in
 * front and known reasons replaced. Everything else keeps its own words without the technical wrapper,
 * translated where the main process only knows them in English. */
export function failureMessage(reason: unknown, language: LanguagePreference): string {
  const report = failureText(reason);
  const own = coreFailure(language, report) ?? report;
  const action = /^Error invoking remote method 'studio:(\w+)'/u.exec(reason instanceof Error ? reason.message : '')?.[1];
  const title = action && Object.hasOwn(titles, action) ? titles[action] : undefined;
  if (!title) return own;
  const text = texts[language];
  for (const [pattern, key] of known) {
    const match = pattern.exec(report);
    if (match) return `${text[title]}${text.join}${text[key].replace('{0}', () => match[1] ?? '')}`;
  }
  return `${text[title]}${text.join}${own}`;
}
