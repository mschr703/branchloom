import type { KeptRunningReason } from '../../shared/device-runs';
import { russianCountForm, type LanguagePreference } from '../language';

interface AnswerPauseCopy {
  title: string; hint: string; never: string; after: (minutes: number) => string; saveFailed: string;
  planned: string; kept: Record<KeptRunningReason, string>;
  paused: string; pausedAfter: (minutes: number) => string; openQuestion: string; saved: string;
  resume: string; resumeFailed: string; end: string; endHint: string;
}

const copy: Record<LanguagePreference, AnswerPauseCopy> = {
  de: {
    title: 'Bei offener Frage pausieren',
    hint: 'Fragt dich ein Agent etwas und gibt danach nichts mehr aus, wird sein Prozess beendet und der Platz frei. Das Gespräch bleibt gespeichert und geht erst weiter, wenn du es fortsetzt. Hintergrundbefehle des Agenten enden dabei.',
    never: 'Nie', after: minutes => minutes === 1 ? 'nach 1 Minute' : `nach ${minutes} Minuten`, saveFailed: 'Die Wartezeit wurde nicht gespeichert.',
    planned: 'Pause ab',
    kept: {
      agent: 'Läuft weiter: Dieser Agent lässt sich nicht sicher fortsetzen.', 'one-shot': 'Läuft weiter: Ein Einzellauf hat kein gespeichertes Gespräch.',
      route: 'Läuft weiter: In diesem Projekt arbeitet ein Workflow oder die Warteschlange.', team: 'Läuft weiter: Die Karte gehört zu einer Team-Absprache.',
      changed: 'Läuft weiter: Karte oder Arbeitsordner haben sich seit dem Start geändert.', draft: 'Läuft weiter: Im Terminal steht Text, den du noch nicht gesendet hast.',
      conversation: 'Läuft weiter: Das gespeicherte Gespräch lässt sich nicht eindeutig zuordnen.', stop: 'Läuft weiter: Das Anhalten ist fehlgeschlagen.',
    },
    paused: 'Pausiert', pausedAfter: minutes => `Pausiert nach ${minutes === 1 ? '1 Minute' : `${minutes} Minuten`} ohne Ausgabe`, openQuestion: 'Offene Frage',
    saved: 'Das Gespräch ist gespeichert. Setze den Lauf fort, dann erreicht deine Antwort den Agenten.',
    resume: 'Fortsetzen', resumeFailed: 'Der Lauf wurde nicht fortgesetzt.', end: 'Nicht fortsetzen', endHint: 'Der Lauf bleibt gestoppt, die Frage unbeantwortet.',
  },
  en: {
    title: 'Pause on an open question',
    hint: 'When an agent asks you something and then prints nothing more, its process ends and the slot is freed. The conversation stays saved and only continues when you resume it. Background commands of the agent end with it.',
    never: 'Never', after: minutes => minutes === 1 ? 'after 1 minute' : `after ${minutes} minutes`, saveFailed: 'The waiting time was not saved.',
    planned: 'Pause from',
    kept: {
      agent: 'Keeps running: this agent cannot be resumed safely.', 'one-shot': 'Keeps running: a one-shot run has no saved conversation.',
      route: 'Keeps running: a workflow or the queue is working in this project.', team: 'Keeps running: the card belongs to a team agreement.',
      changed: 'Keeps running: the card or its folder changed since the start.', draft: 'Keeps running: the terminal holds text that you have not sent yet.',
      conversation: 'Keeps running: the saved conversation cannot be identified for certain.', stop: 'Keeps running: stopping it failed.',
    },
    paused: 'Paused', pausedAfter: minutes => `Paused after ${minutes === 1 ? '1 minute' : `${minutes} minutes`} without output`, openQuestion: 'Open question',
    saved: 'The conversation is saved. Resume the run so that your answer reaches the agent.',
    resume: 'Resume', resumeFailed: 'The run was not resumed.', end: 'Do not resume', endHint: 'The run stays stopped and the question unanswered.',
  },
  fr: {
    title: 'Mettre en pause sur question ouverte',
    hint: 'Si un agent vous pose une question et n’affiche plus rien ensuite, son processus se termine et la place se libère. La conversation reste enregistrée et ne reprend que si vous la relancez. Les commandes en arrière-plan de l’agent s’arrêtent aussi.',
    never: 'Jamais', after: minutes => minutes === 1 ? 'après 1 minute' : `après ${minutes} minutes`, saveFailed: 'Le délai n’a pas été enregistré.',
    planned: 'Pause à partir de',
    kept: {
      agent: 'Continue : cet agent ne peut pas être repris de façon sûre.', 'one-shot': 'Continue : une exécution unique n’a pas de conversation enregistrée.',
      route: 'Continue : un workflow ou la file travaille dans ce projet.', team: 'Continue : la carte fait partie d’un accord d’équipe.',
      changed: 'Continue : la carte ou son dossier a changé depuis le démarrage.', draft: 'Continue : le terminal contient un texte que vous n’avez pas encore envoyé.',
      conversation: 'Continue : la conversation enregistrée ne peut pas être identifiée avec certitude.', stop: 'Continue : l’arrêt a échoué.',
    },
    paused: 'En pause', pausedAfter: minutes => `En pause après ${minutes === 1 ? '1 minute' : `${minutes} minutes`} sans sortie`, openQuestion: 'Question ouverte',
    saved: 'La conversation est enregistrée. Reprenez l’exécution pour que votre réponse parvienne à l’agent.',
    resume: 'Reprendre', resumeFailed: 'L’exécution n’a pas repris.', end: 'Ne pas reprendre', endHint: 'L’exécution reste arrêtée et la question sans réponse.',
  },
  'zh-CN': {
    title: '有未回答的问题时暂停',
    hint: '如果智能体向你提问后不再有任何输出，其进程会结束并释放位置。对话会保留，只有在你选择继续后才会恢复。智能体的后台命令也会随之结束。',
    never: '从不', after: minutes => `${minutes} 分钟后`, saveFailed: '等待时间未保存。',
    planned: '暂停时间',
    kept: {
      agent: '继续运行：该智能体无法安全恢复。', 'one-shot': '继续运行：单次运行没有保存的对话。', route: '继续运行：该项目中有工作流或队列正在工作。',
      team: '继续运行：该卡片属于团队约定。', changed: '继续运行：卡片或其文件夹在启动后已更改。', draft: '继续运行：终端中有你尚未发送的文字。',
      conversation: '继续运行：无法明确识别已保存的对话。', stop: '继续运行：停止失败。',
    },
    paused: '已暂停', pausedAfter: minutes => `${minutes} 分钟无输出后已暂停`, openQuestion: '未回答的问题',
    saved: '对话已保存。继续运行后，你的回答才能送达智能体。',
    resume: '继续', resumeFailed: '运行未能继续。', end: '不再继续', endHint: '运行保持停止，问题保持未回答。',
  },
  ru: {
    title: 'Пауза при открытом вопросе',
    hint: 'Если агент задал вам вопрос и больше ничего не выводит, его процесс завершается, а место освобождается. Разговор сохраняется и продолжится, только когда вы его возобновите. Фоновые команды агента при этом завершаются.',
    never: 'Никогда', after: minutes => `через ${minutes} ${russianCountForm(minutes, 'минуту', 'минуты', 'минут')}`, saveFailed: 'Время ожидания не сохранено.',
    planned: 'Пауза с',
    kept: {
      agent: 'Работает дальше: этого агента нельзя надёжно возобновить.', 'one-shot': 'Работает дальше: у разового запуска нет сохранённого разговора.',
      route: 'Работает дальше: в этом проекте выполняется процесс или очередь.', team: 'Работает дальше: карточка входит в командную договорённость.',
      changed: 'Работает дальше: карточка или её папка изменились после запуска.', draft: 'Работает дальше: в терминале есть текст, который вы ещё не отправили.',
      conversation: 'Работает дальше: сохранённый разговор нельзя определить однозначно.', stop: 'Работает дальше: остановить не удалось.',
    },
    paused: 'На паузе', pausedAfter: minutes => `На паузе после ${minutes} ${russianCountForm(minutes, 'минуты', 'минут', 'минут')} без вывода`, openQuestion: 'Открытый вопрос',
    saved: 'Разговор сохранён. Возобновите запуск, чтобы ваш ответ дошёл до агента.',
    resume: 'Возобновить', resumeFailed: 'Запуск не возобновлён.', end: 'Не возобновлять', endHint: 'Запуск останется остановленным, а вопрос без ответа.',
  },
};

export const answerPauseCopy = (language: LanguagePreference): AnswerPauseCopy => copy[language];
