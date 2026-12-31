import { phraseBook } from '../phrase-book';
import { taskToolMessages } from './task-tool-message-language';

/** Rules that were read out of a correction. They wait for the person. */
export const ruleSuggestionText = phraseBook({
  'Als Projektregel merken?': ['Keep it as a project rule?', 'Garder comme règle du projet ?', '要记为项目规则吗？', 'Запомнить как правило проекта?'],
  'Was du übernimmst, bekommt jeder neue Agent in diesem Projekt beim Start mit.': [
    'Every new agent in this project gets what you accept when it starts.',
    'Chaque nouvel agent de ce projet reçoit au démarrage ce que vous acceptez.',
    '你采纳的内容，此项目中的每个新智能体启动时都会收到。',
    'Каждый новый агент в этом проекте получит при запуске то, что вы примете.'],
  'Du an den Agenten': ['You to the agent', 'Vous à l’agent', '你对智能体说', 'Вы агенту'],
  'Dein Kommentar zur Änderung': ['Your comment on the change', 'Votre commentaire sur la modification', '你对更改的评论', 'Ваш комментарий к правке'],
  'Dein Grund für die neue Aufgabe': ['Your reason for the new task text', 'Votre raison de changer la tâche', '你更改任务的原因', 'Ваша причина изменить задачу'],
  'Du an den Manager': ['You to the manager', 'Vous au manager', '你对项目经理说', 'Вы менеджеру'],
  'Das siehst nur du. Was du übernimmst, bekommt jeder neue Agent in diesem Projekt beim Start mit, egal wer im Team ihn startet.': [
    'Only you see this. Every new agent in this project gets what you accept when it starts, no matter who in the team starts it.',
    'Vous seul voyez ceci. Chaque nouvel agent de ce projet reçoit au démarrage ce que vous acceptez, peu importe qui le démarre dans l’équipe.',
    '只有你能看到这些内容。你采纳后，无论团队中由谁启动，此项目中的每个新智能体启动时都会收到。',
    'Это видите только вы. Каждый новый агент в этом проекте получит при запуске то, что вы примете, кто бы в команде его ни запустил.'],
  'Du im Team-Chat': ['You in the team chat', 'Vous dans le chat de l’équipe', '你在团队聊天中说', 'Вы в чате команды'],
  '{0} im Team-Chat': ['{0} in the team chat', '{0} dans le chat de l’équipe', '{0} 在团队聊天中说', '{0} в чате команды'],
  'Übernehmen': ['Accept', 'Accepter', '采纳', 'Принять'],
  'Ändern': ['Change', 'Modifier', '修改', 'Изменить'],
  'Verwerfen': ['Dismiss', 'Rejeter', '忽略', 'Отклонить'],
  'Abbrechen': ['Cancel', 'Annuler', '取消', 'Отмена'],
  'Regeltext': ['Rule text', 'Texte de la règle', '规则文本', 'Текст правила'],
  'Wofür gilt die Regel?': ['What is the rule for?', 'À quoi s’applique la règle ?', '这条规则针对什么？', 'К чему относится правило?'],
  'Für das Ergebnis': ['For the result', 'Au résultat', '针对结果', 'К результату'],
  'Nur wie der Agent mit mir schreibt': ['Only for how the agent writes to me', 'Seulement à la façon dont l’agent m’écrit', '仅针对智能体给我写消息的方式', 'Только к тому, как агент мне пишет'],
  'Fertige Karten, die noch nicht übernommen sind, brauchen dafür einen neuen Lauf.': [
    'Finished cards that are not adopted yet need a new run for it.',
    'Les cartes terminées qui ne sont pas encore intégrées ont alors besoin d’une nouvelle exécution.',
    '已完成但尚未集成的卡片需要为此重新运行。',
    'Готовым карточкам, которые ещё не перенесены, понадобится новый запуск.'],
  'Fertige Karten bleiben frei. Vor der Übernahme steht die Regel dort als Hinweis.': [
    'Finished cards are not held back. The rule is shown there as a note before you adopt them.',
    'Les cartes terminées ne sont pas bloquées. La règle y est rappelée avant l’intégration.',
    '已完成的卡片不受影响。集成之前，卡片上会显示这条规则作为提示。',
    'Готовые карточки не задерживаются. Перед переносом там будет показано это правило.'],
  'Nur fürs Gespräch, nicht fürs Ergebnis.': ['Only about the conversation, not the result.', 'Seulement pour la conversation, pas pour le résultat.', '仅针对对话，不针对结果。', 'Только для разговора, не для результата.'],
  'In einem geteilten Projekt gilt jede Regel für das Ergebnis.': ['In a shared project every rule is for the result.', 'Dans un projet partagé, chaque règle s’applique au résultat.', '在共享项目中，每条规则都针对结果。', 'В общем проекте каждое правило относится к результату.'],
  '{0}: {1}': ['{0}: {1}', '{0} : {1}', '{0}：{1}', '{0}: {1}'],
  'Gemerkt. Neue Agenten in diesem Projekt bekommen sie beim Start mit.': [
    'Kept. New agents in this project get it when they start.',
    'C’est noté. Les nouveaux agents de ce projet la reçoivent au démarrage.',
    '已记住。此项目中的新智能体启动时会收到这条规则。',
    'Запомнено. Новые агенты в этом проекте получат это правило при запуске.'],
}, taskToolMessages);
export type RuleSuggestionPhrase = keyof typeof ruleSuggestionText.book;
