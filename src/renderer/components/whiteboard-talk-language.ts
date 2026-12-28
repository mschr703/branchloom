import { useMemo } from 'react';
import { fill } from '../shortcut-language';
import { useUiLanguage } from '../ui-language';

const strings = {
  de: ['Plan vorschlagen', 'Whiteboard-Chat', 'Antwortet…', 'Antwort ansehen', 'Der Agent prüft Lücken, Doppelungen und Reihenfolge. Dazu liest er auch die Titel und Spalten offener Kanban-Karten.',
    'Privat mit dem Agenten besprechen oder planen', 'Gespräch schließen', 'Neues Gespräch',
    'Das Gespräch siehst nur du. Es geht um das offene Whiteboard und alle Whiteboards darin.',
    'Nachricht an den Agenten', 'Was fehlt hier noch?', 'Worauf soll er achten? Darf leer bleiben.', 'Senden',
    'Bezieht sich auf', 'Aus dem Projekt', 'Vorschlag ansehen', 'Schließe zuerst ab, was auf der Fläche offen ist.',
    'Nicht mitgeschickt, weil es nach Zugangsdaten aussieht: {n}', 'Nicht mitgelesen, weil es zu viel für eine Frage ist: {n}',
    'Deine Nachricht, der Projektname und ein Überblick über die Boxen, ihre Texte, Lage und Verbindungen auf diesem Whiteboard und den Whiteboards darin. Bei einer Texteingabe kommen bis zu vier passende Stellen aus dem Projekt hinzu. Bilder, Dateien und erkannte Zugangsdaten bleiben hier.',
    'Nicht mitgeschickt, weil es nach Zugangsdaten aussieht oder nur auf diesem Gerät liegt: {n}',
    'Deine Nachricht und ein Überblick über die gemeinsamen Boxen, ihre Texte, Lage und Verbindungen auf diesem Whiteboard und den Whiteboards darin. Lokale Anhänge, private Entwürfe und erkannte Zugangsdaten bleiben hier.'],
  en: ['Suggest a plan', 'Whiteboard chat', 'Answering…', 'View answer', 'The agent checks for gaps, duplicates and steps out of order. It also reads the titles and columns of open Kanban cards.',
    'Discuss or plan privately with the agent', 'Close conversation', 'New conversation',
    'Only you can see this conversation. It covers the open whiteboard and the whiteboards inside it.',
    'Message to the agent', 'What is still missing here?', 'What should it look out for? May stay empty.', 'Send',
    'Refers to', 'From the project', 'View proposal', 'First finish what is still open on the canvas.',
    'Not sent because it looks like credentials: {n}', 'Not read because it is too much for one question: {n}',
    'Your message, the project name and an overview of boxes, text, positions and connections on this whiteboard and the whiteboards inside it. If you enter text, the agent also gets up to four matching project excerpts. Images, files and detected credentials stay here.',
    'Not sent because it looks like credentials or only exists on this device: {n}',
    'Your message and an overview of shared boxes, text, positions and connections on this whiteboard and the whiteboards inside it. Local attachments, private drafts and detected credentials stay here.'],
  fr: ['Proposer un plan', 'Chat du tableau', 'Réponse en cours…', 'Voir la réponse', 'L’agent repère les oublis, les doublons et les étapes mal ordonnées. Il lit aussi les titres et les colonnes des cartes Kanban ouvertes.',
    'Discuter ou planifier en privé avec l’agent', 'Fermer la conversation', 'Nouvelle conversation',
    'Vous seul voyez cette conversation. Elle porte sur le tableau ouvert et les tableaux qu’il contient.',
    'Message à l’agent', 'Que manque-t-il encore ici ?', 'À quoi doit-il faire attention ? Peut rester vide.', 'Envoyer',
    'Se rapporte à', 'Issu du projet', 'Voir la proposition', 'Terminez d’abord ce qui est ouvert sur la surface.',
    'Non envoyé, car cela ressemble à des identifiants : {n}', 'Non lu, car c’est trop pour une seule question : {n}',
    'Votre message, le nom du projet et un aperçu des blocs, textes, positions et liens du tableau ouvert et des tableaux qu’il contient. Si vous saisissez du texte, l’agent reçoit aussi jusqu’à quatre extraits pertinents du projet. Les images, fichiers et identifiants détectés restent ici.',
    'Non envoyé, car cela ressemble à des identifiants ou n’existe que sur cet appareil : {n}',
    'Votre message et un aperçu des blocs partagés, textes, positions et liens du tableau ouvert et des tableaux qu’il contient. Les pièces jointes locales, brouillons privés et identifiants détectés restent ici.'],
  'zh-CN': ['提出计划', '白板对话', '正在回答…', '查看回答', '智能体会检查遗漏、重复和步骤顺序，并读取看板上未完成卡片的标题和所在列。',
    '与智能体私下讨论或规划', '关闭对话', '新对话',
    '只有你能看到此对话。讨论范围包括当前白板和其中的子白板。',
    '发给智能体的消息', '这里还缺什么？', '需要注意什么？可以留空。', '发送',
    '涉及', '来自项目', '查看建议', '请先完成画布上尚未结束的操作。',
    '因疑似凭据而未发送：{n}', '因一次提问容纳不下而未阅读：{n}',
    '你的消息、项目名称，以及当前白板和子白板中内容框的文字、位置和连线概览。如果你输入文字，智能体还会收到最多四段相关项目内容。图片、文件和识别出的凭据不会发送。',
    '因疑似凭据或仅存在于此设备而未发送：{n}',
    '你的消息，以及当前白板和子白板中共享内容框的文字、位置和连线概览。本地附件、私人草稿和识别出的凭据不会发送。'],
  ru: ['Предложить план', 'Чат доски', 'Отвечает…', 'Посмотреть ответ', 'Агент проверит пропуски, повторы и порядок действий. Он также прочитает названия открытых карточек канбана и их столбцов.',
    'Обсудить или составить план в личном чате с агентом', 'Закрыть разговор', 'Новый разговор',
    'Этот разговор видите только вы. Он касается открытой доски и вложенных досок.',
    'Сообщение агенту', 'Чего здесь ещё не хватает?', 'На что обратить внимание? Можно оставить пустым.', 'Отправить',
    'Относится к', 'Из проекта', 'Посмотреть предложение', 'Сначала завершите то, что открыто на холсте.',
    'Не отправлено, похоже на данные для входа: {n}', 'Не прочитано, слишком много для одного вопроса: {n}',
    'Ваше сообщение, название проекта и обзор блоков, текстов, расположения и связей на этой доске и вложенных досках. Если вы введёте текст, агент также получит до четырёх подходящих отрывков из проекта. Изображения, файлы и обнаруженные данные для входа останутся здесь.',
    'Не отправлено, похоже на данные для входа или есть только на этом устройстве: {n}',
    'Ваше сообщение и обзор общих блоков, текстов, расположения и связей на этой доске и вложенных досках. Локальные вложения, личные черновики и обнаруженные данные для входа останутся здесь.'],
} as const;

const modes = {
  de: { mode: 'Auftrag an den Agenten', discuss: 'Besprechen', planning: 'Planen', wish: 'Wunsch für den Plan (optional)',
    discussHint: 'Stell eine Frage zum Whiteboard.', preview: 'Änderungen siehst du erst als Vorschau.',
    cards: 'Dazu kommen Titel und Spalten von bis zu 80 offenen Karten.', history: 'Die letzten drei Fragen und Antworten gehen mit.',
    selected: 'Der Agent erhält auch die ausgewählten Änderungen aus der Vorschau.' },
  en: { mode: 'Agent request', discuss: 'Discuss', planning: 'Plan', wish: 'Request for the plan (optional)',
    discussHint: 'Ask a question about this whiteboard.', preview: 'You see a preview before anything changes.',
    cards: 'The agent also gets titles and columns for up to 80 open cards.', history: 'The last three questions and answers are included.',
    selected: 'The agent also gets the changes you selected in the preview.' },
  fr: { mode: 'Demande à l’agent', discuss: 'Discuter', planning: 'Planifier', wish: 'Souhait pour le plan (facultatif)',
    discussHint: 'Posez une question sur ce tableau.', preview: 'Vous voyez un aperçu avant toute modification.',
    cards: 'L’agent reçoit aussi les titres et colonnes de 80 cartes ouvertes au maximum.', history: 'Les trois dernières questions et réponses sont incluses.',
    selected: 'L’agent reçoit aussi les modifications sélectionnées dans l’aperçu.' },
  'zh-CN': { mode: '请求类型', discuss: '讨论', planning: '规划', wish: '计划要求（可选）',
    discussHint: '就当前白板提出问题。', preview: '更改前会先显示预览。',
    cards: '还会发送最多 80 张未完成卡片的标题和所在列。', history: '包括最近三轮问答。',
    selected: '还会发送你在预览中选择的更改。' },
  ru: { mode: 'Запрос агенту', discuss: 'Обсудить', planning: 'Планировать', wish: 'Пожелание к плану (необязательно)',
    discussHint: 'Задайте вопрос об этой доске.', preview: 'Сначала вы увидите предлагаемые изменения.',
    cards: 'Агент также получит названия открытых карточек и их столбцов (до 80 карточек).', history: 'Включены последние три вопроса и ответа.',
    selected: 'Агент также получит изменения, выбранные при просмотре предложения.' },
} as const;

export function useWhiteboardTalkText() {
  const language = useUiLanguage();
  return useMemo(() => {
    const [plan, talk, answering, unseen, planHint, title, close, restart, intro, label, askHint, wishHint, send, cited, sources, view, blocked, withheld, left, sent, teamWithheld, teamSent] = strings[language];
    const counted = (text: string) => (n: number) => fill(text, { n: String(n) });
    return { ...modes[language], plan, talk, answering, unseen, planHint, title, close, restart, intro, label, askHint, wishHint, send, cited, sources, view, blocked,
      left: counted(left), own: { withheld: counted(withheld), sent }, team: { withheld: counted(teamWithheld), sent: teamSent } };
  }, [language]);
}
