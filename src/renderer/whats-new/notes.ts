import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string): Record<LanguagePreference, string> => ({ de, en, fr, 'zh-CN': zh, ru });

/**
 * What the window "What's new" shows, written once for a release and shipped inside the app.
 * How to write the next one: docs/WHATS_NEW.md
 */
export const notes = {
  version: '0.1.27',
  items: [
    {
      id: 'results',
      title: line('Ergebnisse auf einen Blick', 'Results at a glance', 'Les résultats d’un coup d’œil', '结果一目了然', 'Результаты с одного взгляда'),
      text: line('Sieh, was heute fertig wurde, was gerade läuft und was auf dich wartet. „Erklär mir das“ sagt es dir in einfachen Worten.',
        'See what was finished today, what is running and what is waiting for you. “Explain this to me” puts it in simple words.',
        'Voyez ce qui a été terminé aujourd’hui, ce qui est en cours et ce qui vous attend. « Explique-moi » le dit avec des mots simples.',
        '查看今天完成了什么、正在运行什么，以及什么在等你处理。“给我讲讲”会用简单的话说明。',
        'Смотрите, что сегодня готово, что сейчас выполняется и что ждёт вас. «Объясни мне это» расскажет простыми словами.'),
    },
    {
      id: 'manager',
      title: line('Der Manager liest im Chat mit', 'The manager reads along in the chat', 'Le gestionnaire suit la discussion', '管理器会关注聊天', 'Менеджер читает чат'),
      text: line('Schreibt im Team-Chat, was ihr braucht. Er macht Karten daraus, und ein Klick startet den Agenten. Der Owner schaltet es im Chat einmal ein.',
        'Write in the team chat what you need. It turns that into cards, and one click starts the agent. The owner switches it on once in the chat.',
        'Écrivez dans la discussion d’équipe ce dont vous avez besoin. Il en fait des cartes, et un clic lance l’agent. Le propriétaire l’active une fois dans la discussion.',
        '在团队聊天中写下你们的需求。它会据此创建卡片，点击一下即可启动智能体。所有者在聊天中开启一次即可。',
        'Напишите в чате команды, что вам нужно. Он сделает из этого карточки, а агент запускается одним нажатием. Владелец включает это один раз в чате.'),
    },
    {
      id: 'feedback',
      title: line('Feedback beim Ausprobieren', 'Feedback while you try things out', 'Des retours pendant vos essais', '边试用边反馈', 'Отзывы прямо во время пробы'),
      text: line('Rede einfach los und mach Bilder, während du testest. Daraus werden Entwürfe für Karten, die du nur noch prüfst.',
        'Just talk and take pictures while you test. They become drafts for cards that you only have to check.',
        'Parlez et prenez des images pendant vos tests. Il en sort des brouillons de cartes, qu’il ne vous reste qu’à vérifier.',
        '测试时直接说话并截图。它们会变成卡片草稿，你只需检查即可。',
        'Просто говорите и делайте снимки во время проверки. Из этого получатся черновики карточек, вам останется их проверить.'),
    },
    {
      id: 'whiteboard',
      title: line('Whiteboard mit Agent', 'Whiteboard with an agent', 'Tableau blanc avec un agent', '白板与智能体', 'Холст вместе с агентом'),
      text: line('„Durchplanen“ liest das ganze Whiteboard und schlägt vor, was noch fehlt. Du entscheidest, was davon bleibt. Whiteboards passen jetzt auch ineinander.',
        '“Plan it through” reads the whole whiteboard and suggests what is still missing. You decide what stays. Whiteboards now also fit inside each other.',
        '« Planifier » lit tout le tableau blanc et propose ce qui manque encore. Vous décidez de ce qui reste. Un tableau blanc peut maintenant en contenir d’autres.',
        '“完善计划”会阅读整个白板，并建议还缺少什么。保留哪些由你决定。现在白板里还可以放入其他白板。',
        '«Продумать план» читает весь холст и предлагает, чего ещё не хватает. Вы решаете, что останется. Теперь холсты можно вкладывать друг в друга.'),
    },
    {
      id: 'undo',
      title: line('Vorher, nachher und zurück', 'Before, after and back', 'Avant, après et retour', '之前、之后与撤回', 'До, после и обратно'),
      text: line('Wo es Bilder gibt, siehst du vorher und nachher nebeneinander. Passt etwas nicht, holst du es mit „Zurücknehmen“ wieder aus dem Projekt.',
        'Where there are pictures, you see before and after side by side. If something is not right, “Take back” takes it out of the project again.',
        'Quand il y a des images, vous voyez l’avant et l’après côte à côte. Si quelque chose ne va pas, « Annuler l’intégration » le retire du projet.',
        '如果有图片，你可以并排查看之前和之后。如有不妥，用“撤回”即可将其从项目中移除。',
        'Если есть снимки, вы видите «до» и «после» рядом. Если что-то не подходит, «Отменить перенос» уберёт это из проекта.'),
    },
  ],
};
