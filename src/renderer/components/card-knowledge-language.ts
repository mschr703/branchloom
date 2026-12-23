import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });

const labels = {
  release: line('Als Projektwissen freigeben', 'Release as project knowledge', 'Valider comme connaissances du projet', '批准为项目知识', 'Разрешить как знания о проекте'),
  confirm: line('Freigeben', 'Release', 'Valider', '批准', 'Разрешить'),
  withdraw: line('Freigabe zurücknehmen', 'Withdraw the release', 'Retirer la validation', '撤销批准', 'Отозвать разрешение'),
  hint: line('Prüfe den Text. Danach kannst du ihn bei passenden Aufgaben vor dem Agentenstart auswählen. Ein Lauf bekommt ihn nur mit dieser Auswahl.',
    'Check the text. You can then select it for matching tasks before you start an agent. A run receives it only if you select it.',
    'Vérifiez le texte. Vous pourrez ensuite le choisir pour les tâches concernées avant de lancer un agent. Une exécution ne le reçoit que si vous le choisissez.',
    '请检查文本。之后可在启动智能体前为相关任务选用它。只有选用后，运行才会收到该文本。',
    'Проверьте текст. Затем его можно будет выбрать для подходящих задач перед запуском агента. Запуск получит его, только если вы его выберете.'),
  open: line('Noch nicht als Projektwissen freigegeben.', 'Not released as project knowledge yet.', 'Pas encore validé comme connaissances du projet.',
    '尚未批准为项目知识。', 'Ещё не разрешено как знания о проекте.'),
  released: line('Freigegebenes Projektwissen seit {date}. Vor dem Agentenstart auswählbar.', 'Released project knowledge since {date}. You can select it before an agent starts.',
    'Connaissances du projet validées depuis le {date}. À choisir avant de lancer un agent.', '自 {date} 起为已批准的项目知识。可在启动智能体前选用。',
    'Разрешённые знания о проекте (с {date}). Их можно выбрать перед запуском агента.'),
  changed: line('Der Text hat sich seit der Freigabe geändert. Prüfe ihn und gib ihn neu frei.', 'The text has changed since its release. Check it and release it again.',
    'Le texte a changé depuis sa validation. Vérifiez-le et validez-le à nouveau.', '批准后文本已更改。请检查并重新批准。',
    'Текст изменился после разрешения. Проверьте его и разрешите снова.'),
  protected: line('Der Text enthält möglicherweise Zugangsdaten oder private Pfade und lässt sich nicht freigeben.',
    'The text may contain credentials or private paths and cannot be released.',
    'Le texte contient peut-être des identifiants ou des chemins privés et ne peut pas être validé.',
    '文本可能包含凭据或私人路径，无法批准。', 'Текст может содержать данные для входа или личные пути, поэтому его нельзя разрешить.'),
  unreadable: line('Du darfst den Text dieser Karte nicht lesen.', 'You are not allowed to read the text of this card.', 'Vous n’avez pas le droit de lire le texte de cette carte.',
    '你无权阅读此卡片的文本。', 'У вас нет права читать текст этой карточки.'),
  old: line('Dieser Teamserver kann Referenzen noch nicht freigeben. Er muss zuerst aktualisiert werden.', 'This team server cannot release references yet. It has to be updated first.',
    'Ce serveur d’équipe ne peut pas encore valider des références. Il doit d’abord être mis à jour.', '此团队服务器尚不能批准参考资料。请先更新服务器。',
    'Этот сервер команды пока не умеет разрешать справки. Сначала его нужно обновить.'),
  shortened: line('Gekürzt. Ein Agent bekommt nur diesen Teil.', 'Shortened. An agent receives only this part.', 'Texte abrégé. Un agent ne reçoit que cette partie.',
    '已截短。智能体只会收到这一部分。', 'Сокращено. Агент получит только эту часть.'),
  releasing: line('Wird freigegeben', 'Will be released', 'Sera validé', '将批准', 'Будет разрешено'),
  kept: line('Bleibt gesperrt', 'Stays blocked', 'Reste bloqué', '保持锁定', 'Останется закрытым'),
  already: line('Schon freigegeben', 'Already released', 'Déjà validé', '已批准', 'Уже разрешено'),
  done: line('Als Projektwissen freigegeben: {n}', 'Released as project knowledge: {n}', 'Validés comme connaissances du projet : {n}',
    '已批准为项目知识：{n}', 'Разрешено как знания о проекте: {n}'),
};

export const knowledgeText = (language: LanguagePreference) => (key: keyof typeof labels, values: { n?: number; date?: string } = {}) =>
  labels[key][language].replace('{n}', () => String(values.n ?? 0)).replace('{date}', () => values.date ?? '');
