import { useMemo } from 'react';
import { fill } from '../shortcut-language';
import { useUiLanguage } from '../ui-language';

const strings = {
  de: ['Durchplanen', 'Mit Agent reden', 'Antwortet…', 'Antwort ansehen', 'Der Agent liest das ganze Whiteboard und schlägt vor, wie es weitergeht',
    'Gespräch am Whiteboard', 'Gespräch schließen', 'Neues Gespräch',
    'Er liest dieses Whiteboard mit allem, was darin liegt. Änderungen zeigt er dir erst als Vorschlag.',
    'Nachricht an den Agenten', 'Was fehlt hier noch?', 'Worauf soll er achten? Darf leer bleiben.', 'Senden',
    'Bezieht sich auf', 'Aus dem Projekt', 'Vorschlag ansehen', 'Schließe zuerst ab, was auf der Fläche offen ist.',
    'Nicht mitgeschickt, weil es nach Zugangsdaten aussieht: {n}', 'Nicht mitgelesen, weil es zu viel für eine Frage ist: {n}',
    'Titel und Texte der Boxen hier und in den inneren Whiteboards, mit ihren Verbindungen, dazu bis zu vier passende Stellen aus dem Projekt. Beim Durchplanen auch die Titel offener Karten. Bilder, Dateien und was nach Zugangsdaten aussieht, bleiben hier.',
    'Nicht mitgeschickt, weil es nach Zugangsdaten aussieht oder nur auf diesem Gerät liegt: {n}',
    'Titel und Texte der gemeinsamen Boxen hier und in den inneren Whiteboards, mit ihren Verbindungen. Beim Durchplanen auch die Titel offener Karten. Lokale Anhänge, eigene Entwürfe und was nach Zugangsdaten aussieht, bleiben hier. Das Gespräch siehst nur du.'],
  en: ['Plan it through', 'Talk to agent', 'Answering…', 'View answer', 'The agent reads the whole whiteboard and suggests how to go on',
    'Conversation about the whiteboard', 'Close conversation', 'New conversation',
    'It reads this whiteboard with everything inside. Changes are only shown to you as a proposal.',
    'Message to the agent', 'What is still missing here?', 'What should it look out for? May stay empty.', 'Send',
    'Refers to', 'From the project', 'View proposal', 'First finish what is still open on the canvas.',
    'Not sent because it looks like credentials: {n}', 'Not read because it is too much for one question: {n}',
    'Titles and texts of the boxes here and in the inner whiteboards, with their connections, and up to four matching passages from the project. For planning also the titles of open cards. Images, files and anything that looks like credentials stay here.',
    'Not sent because it looks like credentials or only exists on this device: {n}',
    'Titles and texts of the shared boxes here and in the inner whiteboards, with their connections. For planning also the titles of open cards. Local attachments, your own drafts and anything that looks like credentials stay here. Only you see this conversation.'],
  fr: ['Planifier', 'Parler à l’agent', 'Réponse en cours…', 'Voir la réponse', 'L’agent lit tout le tableau blanc et propose la suite',
    'Conversation sur le tableau blanc', 'Fermer la conversation', 'Nouvelle conversation',
    'Il lit ce tableau blanc avec tout ce qu’il contient. Il ne vous montre les modifications que comme proposition.',
    'Message à l’agent', 'Que manque-t-il encore ici ?', 'À quoi doit-il faire attention ? Peut rester vide.', 'Envoyer',
    'Se rapporte à', 'Issu du projet', 'Voir la proposition', 'Terminez d’abord ce qui est ouvert sur la surface.',
    'Non envoyé, car cela ressemble à des identifiants : {n}', 'Non lu, car c’est trop pour une seule question : {n}',
    'Titres et textes des blocs ici et dans les tableaux intérieurs, avec leurs liaisons, plus quatre passages du projet au maximum. Pour la planification, aussi les titres des cartes ouvertes. Les images, les fichiers et tout ce qui ressemble à des identifiants restent ici.',
    'Non envoyé, car cela ressemble à des identifiants ou n’existe que sur cet appareil : {n}',
    'Titres et textes des blocs partagés ici et dans les tableaux intérieurs, avec leurs liaisons. Pour la planification, aussi les titres des cartes ouvertes. Les pièces jointes locales, vos brouillons et tout ce qui ressemble à des identifiants restent ici. Vous seul voyez cette conversation.'],
  'zh-CN': ['完善计划', '与智能体交谈', '正在回答…', '查看回答', '智能体会阅读整个白板，并建议下一步',
    '白板对话', '关闭对话', '新对话',
    '它会阅读此白板及其中的全部内容。更改只会先作为建议显示给你。',
    '发给智能体的消息', '这里还缺什么？', '需要注意什么？可以留空。', '发送',
    '涉及', '来自项目', '查看建议', '请先完成画布上尚未结束的操作。',
    '因疑似凭据而未发送：{n}', '因一次提问容纳不下而未阅读：{n}',
    '此处和内部白板中内容框的标题与文字及其连线，以及最多四处相关项目内容。完善计划时还包括未完成卡片的标题。图片、文件和疑似凭据的内容不会发送。',
    '因疑似凭据或仅存在于此设备而未发送：{n}',
    '此处和内部白板中共享内容框的标题与文字及其连线。完善计划时还包括未完成卡片的标题。本地附件、你自己的草稿和疑似凭据的内容不会发送。只有你能看到此对话。'],
  ru: ['Продумать план', 'Поговорить с агентом', 'Отвечает…', 'Посмотреть ответ', 'Агент читает весь холст и предлагает, как продолжить',
    'Разговор о холсте', 'Закрыть разговор', 'Новый разговор',
    'Он читает этот холст со всем содержимым. Изменения сначала показывает вам как предложение.',
    'Сообщение агенту', 'Чего здесь ещё не хватает?', 'На что обратить внимание? Можно оставить пустым.', 'Отправить',
    'Относится к', 'Из проекта', 'Посмотреть предложение', 'Сначала завершите то, что открыто на холсте.',
    'Не отправлено, похоже на данные для входа: {n}', 'Не прочитано, слишком много для одного вопроса: {n}',
    'Названия и тексты блоков здесь и на внутренних холстах, их связи и до четырёх подходящих мест из проекта. Для плана также названия открытых карточек. Изображения, файлы и всё похожее на данные для входа остаются здесь.',
    'Не отправлено, похоже на данные для входа или есть только на этом устройстве: {n}',
    'Названия и тексты общих блоков здесь и на внутренних холстах и их связи. Для плана также названия открытых карточек. Локальные вложения, ваши черновики и всё похожее на данные для входа остаются здесь. Этот разговор видите только вы.'],
} as const;

export function useWhiteboardTalkText() {
  const language = useUiLanguage();
  return useMemo(() => {
    const [plan, talk, answering, unseen, planHint, title, close, restart, intro, label, askHint, wishHint, send, cited, sources, view, blocked, withheld, left, sent, teamWithheld, teamSent] = strings[language];
    const counted = (text: string) => (n: number) => fill(text, { n: String(n) });
    return { plan, talk, answering, unseen, planHint, title, close, restart, intro, label, askHint, wishHint, send, cited, sources, view, blocked,
      left: counted(left), own: { withheld: counted(withheld), sent }, team: { withheld: counted(teamWithheld), sent: teamSent } };
  }, [language]);
}
