import type { ExplanationSource } from '../../shared/run-explanation';
import type { LanguagePreference } from '../language';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  explain: line('Erklär mir das', 'Explain this to me', 'Explique-moi', '给我讲讲', 'Объясни мне это'),
  cost: line('Ein Agent liest dafür Auftrag, Bericht und Änderungen. Das verbraucht einmal Tokens, danach bleibt der Text gespeichert.',
    'An agent reads the task, the report and the changes for this. That uses tokens once, then the text stays saved.',
    'Un agent lit pour cela la tâche, le rapport et les modifications. Cela consomme des jetons une seule fois, puis le texte reste enregistré.',
    '智能体会为此阅读任务、报告和更改。只消耗一次令牌，之后文本会保存下来。',
    'Для этого агент прочитает задачу, отчёт и изменения. Токены расходуются один раз, затем текст остаётся сохранённым.'),
  title: line('Einfach erklärt', 'In plain words', 'En termes simples', '简单来说', 'Простыми словами'),
  why: line('Warum', 'Why', 'Pourquoi', '为什么', 'Зачем'),
  noReason: line('Warum das gemacht wurde, hat niemand festgehalten.', 'Nobody wrote down why this was done.', 'Personne n’a noté pourquoi cela a été fait.', '没有人记录这样做的原因。', 'Никто не записал, зачем это сделано.'),
  reads: line('{0} liest den Auftrag, den Bericht und die Änderungen. Das kann eine Minute dauern.', '{0} is reading the task, the report and the changes. This can take a minute.',
    '{0} lit la tâche, le rapport et les modifications. Cela peut prendre une minute.', '{0} 正在阅读任务、报告和更改，可能需要一分钟。', '{0} читает задачу, отчёт и изменения. Это может занять минуту.'),
  someAgent: line('Ein Agent', 'An agent', 'Un agent', '智能体', 'Агент'),
  stop: line('Abbrechen', 'Cancel', 'Annuler', '取消', 'Отмена'),
  nothing: line('Zu diesem Ergebnis gibt es weder einen Bericht noch Änderungen. Darum lässt sich nichts erklären, was belegt ist.',
    'This result has neither a report nor any changes. So there is nothing on record that could be explained.',
    'Ce résultat n’a ni rapport ni modification. Il n’y a donc rien d’attesté à expliquer.',
    '此结果既没有报告也没有更改，因此没有可依据的内容可讲解。',
    'У этого результата нет ни отчёта, ни изменений. Поэтому объяснять нечего.'),
  failed: line('Das ließ sich gerade nicht erklären.', 'This could not be explained right now.', 'L’explication n’a pas abouti.', '暂时无法讲解。', 'Сейчас объяснить не удалось.'),
  noReader: line('Dafür braucht es einen eingeschalteten Agenten mit Claude Code oder Codex.', 'This needs an enabled agent with Claude Code or Codex.', 'Il faut pour cela un agent activé avec Claude Code ou Codex.',
    '这需要一个已启用的、使用 Claude Code 或 Codex 的智能体。', 'Для этого нужен включённый агент с Claude Code или Codex.'),
  who: line('Wer soll es erklären?', 'Who should explain it?', 'Qui doit l’expliquer ?', '由谁来讲解？', 'Кто должен объяснить?'),
  again: line('Noch einmal versuchen', 'Try again', 'Réessayer', '重试', 'Попробовать ещё раз'),
  from: line('Geschrieben aus: {0}.', 'Written from: {0}.', 'Rédigé à partir de : {0}.', '依据：{0}。', 'Составлено по: {0}.'),
} satisfies Record<string, ReturnType<typeof line>>;

const sources: Record<ExplanationSource, ReturnType<typeof line>> = {
  card: line('Auftrag der Karte', 'task of the card', 'tâche de la carte', '卡片任务', 'задача карточки'),
  messages: line('Nachrichten an den Agenten', 'messages to the agent', 'messages à l’agent', '发给智能体的消息', 'сообщения агенту'),
  report: line('Bericht des Agenten', 'report of the agent', 'rapport de l’agent', '智能体的报告', 'отчёт агента'),
  changes: line('Änderungen am Projekt', 'changes to the project', 'modifications du projet', '项目更改', 'изменения в проекте'),
  studio: line('Protokoll aus Roblox Studio', 'record from Roblox Studio', 'journal de Roblox Studio', 'Roblox Studio 记录', 'запись из Roblox Studio'),
  end: line('Ende des Laufs', 'end of the run', 'fin de l’exécution', '运行结束状态', 'завершение запуска'),
};

export type ExplanationTextKey = keyof typeof labels;
export const explanationText = (language: LanguagePreference) => (key: ExplanationTextKey, ...values: string[]) =>
  labels[key][language].replace(/\{(\d)\}/g, (_, index: string) => values[Number(index)] ?? '');
export const sourceNames = (list: readonly ExplanationSource[], language: LanguagePreference) => list.map(source => sources[source][language]).join(language === 'zh-CN' ? '、' : ', ');
