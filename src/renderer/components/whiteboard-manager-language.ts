import type { WhiteboardManagerMissing } from '../../shared/team-whiteboard-ai';
import { useUiLanguage } from '../ui-language';

const row = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });

/** Each reason says what the person can do next. None of them names another member. */
const missing: Record<WhiteboardManagerMissing, ReturnType<typeof row>> = {
  none: row('Auf diesem Gerät ist noch kein Manager gewählt. Das geht im Bereich „Team“.',
    'No manager is chosen on this device yet. You can do that under “Team”.',
    'Aucun responsable IA n’est encore choisi sur cet appareil. Tu peux le faire dans « Équipe ».',
    '此设备尚未选择团队助手。可在“团队”中选择。',
    'На этом устройстве менеджер ещё не выбран. Это можно сделать в разделе «Команда».'),
  unusable: row('Der gewählte Manager ist auf diesem Gerät gerade nicht einsatzbereit. Prüfe Profil und Modell im Bereich „Team“.',
    'The chosen manager is not ready on this device. Check its profile and model under “Team”.',
    'Le responsable IA choisi n’est pas prêt sur cet appareil. Vérifie son profil et son modèle dans « Équipe ».',
    '所选团队助手目前无法在此设备上使用。请在“团队”中检查其配置和模型。',
    'Выбранный менеджер сейчас недоступен на этом устройстве. Проверьте профиль и модель в разделе «Команда».'),
  rights: row('Mit deinen Rechten in diesem Projekt kannst du den Team-Manager hier nicht fragen.',
    'Your permissions in this project do not let you ask the team manager here.',
    'Tes droits dans ce projet ne te permettent pas d’interroger le responsable IA ici.',
    '你在此项目中的权限不允许在这里询问团队助手。',
    'Ваши права в этом проекте не позволяют обращаться здесь к менеджеру команды.'),
  paused: row('Das Projekt ist pausiert. So lange antwortet der Team-Manager nicht.',
    'The project is paused. The team manager does not answer until it continues.',
    'Le projet est en pause. Le responsable IA ne répond pas pendant ce temps.',
    '项目已暂停。在恢复之前，团队助手不会回答。',
    'Проект на паузе. До его продолжения менеджер команды не отвечает.'),
  unreachable: row('Der Team-Manager konnte gerade nicht geprüft werden. Prüfe die Verbindung zum Team.',
    'The team manager could not be checked just now. Check the connection to the team.',
    'Le responsable IA n’a pas pu être vérifié pour le moment. Vérifie la connexion à l’équipe.',
    '暂时无法检查团队助手。请检查与团队的连接。',
    'Сейчас не удалось проверить менеджера команды. Проверьте соединение с командой.'),
};

const copy = {
  choose: row('Oder wähle oben selbst, wer antwortet.', 'Or choose above who answers.', 'Ou choisis ci-dessus qui répond.',
    '也可以在上方自行选择由谁回答。', 'Или выберите выше, кто ответит.'),
  changed: row('Der gewählte Agent oder sein Modell hat sich geändert. Das Gespräch beginnt deshalb neu.',
    'The chosen agent or its model has changed, so the conversation starts over.',
    'L’agent choisi ou son modèle a changé. La discussion recommence donc à zéro.',
    '所选智能体或其模型已更改，因此对话将重新开始。',
    'Выбранный агент или его модель изменились, поэтому беседа начинается заново.'),
  workflowMissing: row('Noch kein Codex-Agent für Gespräche gewählt. Das geht im Bereich „Agenten“.',
    'No Codex agent is chosen for conversations yet. You can do that under “Agents”.',
    'Aucun agent Codex n’est encore choisi pour les discussions. Tu peux le faire dans « Agents ».',
    '尚未为对话选择 Codex 智能体。可在“智能体”中选择。',
    'Агент Codex для бесед ещё не выбран. Это можно сделать в разделе «Агенты».'),
};

export function useWhiteboardManagerText() {
  const language = useUiLanguage();
  return { language, missing: (reason: WhiteboardManagerMissing) => missing[reason][language],
    choose: copy.choose[language], changed: copy.changed[language], workflowMissing: copy.workflowMissing[language] };
}
