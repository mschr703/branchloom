import { languageLocale, type LanguagePreference } from '../language';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  explicit: line('Erst ein gesonderter Klick startet den Agenten.', 'The agent starts only after a separate click.', 'L’agent ne démarre qu’après un clic distinct.', '只有再次点击后才会启动智能体。', 'Агент запускается только отдельным нажатием.'),
  review: line('Auswahl prüfen', 'Review selection', 'Vérifier la sélection', '检查所选内容', 'Проверить выбор'),
  saveFirst: line('Speichere die Änderungen an der ausgewählten Notiz zuerst.', 'Save the changes to the selected note first.', 'Enregistrez d’abord les modifications de la note choisie.', '请先保存所选笔记的更改。', 'Сначала сохраните изменения выбранной заметки.'),
  tooMany: line('Gemeinsam besprechen lassen sich höchstens {n} Ideen. Wähle dafür einige ab.', 'Up to {n} ideas can be discussed together. Deselect some to do that.', 'Une discussion commune accepte {n} idées au maximum. Désélectionnez-en quelques-unes.', '最多可以一起讨论 {n} 个想法。请先取消选择一些。', 'Вместе можно обсудить не более {n} идей. Снимите выбор с некоторых.'),
  preview: line('Gesprächsvorschau', 'Discussion preview', 'Aperçu de la discussion', '讨论预览', 'Предпросмотр обсуждения'),
  goesOut: line('Diese gespeicherten Quellen gehen an den Agenten', 'These saved sources go to the agent', 'Ces sources enregistrées sont envoyées à l’agent', '以下已保存的来源会发送给智能体', 'Эти сохранённые источники отправляются агенту'),
  noNotes: line('Keine weiteren Notizen.', 'No further notes.', 'Aucune autre note.', '没有其他笔记。', 'Других заметок нет.'),
  alsoSent: line('Zusätzlich gehen deine Nachricht, der Gesprächsverlauf, Projektname und Projekt-README (maximal 12 KB) an den gewählten Agenten, der nur liest. Nichts wird automatisch gespeichert, verbunden oder zur Aufgabe.',
    'Your message, the conversation, the project name and the project README (up to 12 KB) also go to the chosen agent, which can only read. Nothing is saved, linked or turned into a task automatically.',
    'Votre message, la conversation, le nom du projet et son README (12 Ko maximum) sont aussi envoyés à l’agent choisi, qui peut seulement lire. Rien n’est enregistré, lié ni transformé en tâche automatiquement.',
    '你的消息、对话记录、项目名称和项目 README（最多 12 KB）也会发送给所选的只读智能体。不会自动保存、关联或转为任务。',
    'Ваше сообщение, ход беседы, имя проекта и README проекта (до 12 КБ) тоже отправляются выбранному агенту с доступом только для чтения. Ничего не сохраняется, не связывается и не становится задачей автоматически.'),
  conversation: line('Gemeinsames Gespräch', 'Joint discussion', 'Discussion commune', '联合讨论', 'Общее обсуждение'),
  separate: line('Für je eine Karte pro Idee kannst du die ausgewählten Originale einzeln ins Board übernehmen.',
    'For one card per idea, add the selected original notes to the board separately.',
    'Pour créer une carte par idée, ajoute les notes originales sélectionnées séparément au tableau.',
    '要为每个想法创建一张卡片，可以把选中的原始笔记逐条添加到看板。',
    'Чтобы создать по карточке на каждую идею, перенеси выбранные исходные заметки на доску по отдельности.'),
  suggestion: line('Unverbindlicher Vorschlag', 'Non-binding suggestion', 'Suggestion sans engagement', '仅供参考的建议', 'Предложение без обязательств'),
  notSaved: line('Vorschlag · nicht gespeichert', 'Suggestion · not saved', 'Suggestion · non enregistrée', '建议 · 未保存', 'Предложение · не сохранено'),
  notes: line('Notizen', 'Notes', 'Notes', '笔记', 'Заметки'),
  checkDraft: line('Entwurf prüfen', 'Review draft', 'Vérifier le brouillon', '检查草稿', 'Проверить черновик'),
  draft: line('Entwurfsvorschau', 'Draft preview', 'Aperçu du brouillon', '草稿预览', 'Предпросмотр черновика'),
  newNote: line('Neue offene Notiz', 'New open note', 'Nouvelle note ouverte', '新的待处理笔记', 'Новая открытая заметка'),
  sources: line('aus {n} gespeicherten Quellen: {titles}', 'from {n} saved sources: {titles}', 'à partir de {n} sources enregistrées : {titles}', '来自 {n} 个已保存的来源：{titles}', 'сохранённые источники ({n}): {titles}'),
  originals: line('Die Ursprünge bleiben offen. Es entsteht keine Karte, Planfreigabe oder Agentensitzung.',
    'The originals stay open. No card, plan approval or agent session is created.',
    'Les notes d’origine restent ouvertes. Aucune carte, validation de plan ni session d’agent n’est créée.',
    '原始笔记保持待处理状态。不会创建卡片、计划批准或智能体会话。',
    'Исходные заметки остаются открытыми. Карточка, согласование плана или сеанс агента не создаются.'),
  save: line('Als neue Notiz speichern', 'Save as new note', 'Enregistrer comme nouvelle note', '保存为新笔记', 'Сохранить как новую заметку'),
  followUp: line('Nachfrage', 'Follow-up question', 'Question complémentaire', '追问', 'Уточняющий вопрос'),
  question: line('Frage zu dieser Auswahl', 'Question about this selection', 'Question sur cette sélection', '关于所选内容的问题', 'Вопрос о выбранном'),
  placeholder: line('Was sollen wir gemeinsam klären?', 'What should we work out together?', 'Que devons-nous clarifier ensemble ?', '我们要一起弄清什么？', 'Что нужно прояснить вместе?'),
  discuss: line('Gemeinsam besprechen', 'Discuss together', 'Discuter ensemble', '一起讨论', 'Обсудить вместе'),
  discard: line('Ungesendete Nachricht verwerfen und neue Notiz speichern?', 'Discard the unsent message and save the new note?', 'Abandonner le message non envoyé et enregistrer la nouvelle note ?', '放弃未发送的消息并保存新笔记？', 'Удалить неотправленное сообщение и сохранить новую заметку?'),
};

/** At least two notes are chosen here. Only Russian has a form of its own for 21, 31 and so on. */
const chosen: Record<LanguagePreference, readonly [few: string, many?: string, one?: string]> = {
  de: ['{n} gespeicherte Ideen ausgewählt.'], en: ['{n} saved ideas selected.'], fr: ['{n} idées enregistrées sélectionnées.'],
  'zh-CN': ['已选择 {n} 个已保存的想法。'], ru: ['Выбраны {n} сохранённые идеи.', 'Выбрано {n} сохранённых идей.', 'Выбрана {n} сохранённая идея.'],
};

export const ideaSelectionText = (language: LanguagePreference) => (key: keyof typeof labels, values: Record<string, string | number> = {}): string =>
  labels[key][language].replace(/\{(\w+)\}/g, (whole, name: string) => String(values[name] ?? whole));

export function ideaSelectionCount(language: LanguagePreference, n: number): string {
  const [few, many = few, one = many] = chosen[language];
  const form = new Intl.PluralRules(languageLocale(language)).select(n);
  return (form === 'one' ? one : form === 'few' ? few : many).replace('{n}', String(n));
}
