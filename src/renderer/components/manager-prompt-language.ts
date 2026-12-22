import type { LanguagePreference } from '../language';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

export const managerPrompts = ['board', 'models', 'ideas', 'repeats'] as const;
export type ManagerPrompt = typeof managerPrompts[number];

const words = {
  library: line('Meine Prompts','My prompts','Mes modèles','我的提问模板','Мои запросы'),
  open: line('Prompts', 'Prompts', 'Suggestions', '提问模板', 'Запросы'),
  scope: line('Privater Entwurf', 'Private draft', 'Brouillon privé', '私人草稿', 'Личный черновик'),
  occupied: line('Im Eingabefeld steht schon ein Entwurf. Leere es, um eine Vorlage zu wählen.',
    'Clear the current draft before choosing a prompt.', 'Effacez le brouillon actuel pour choisir une suggestion.',
    '请先清空当前草稿再选择模板。', 'Очистите текущий черновик, чтобы выбрать запрос.'),
  board: line('Board prüfen', 'Check board', 'Vérifier le tableau', '检查看板', 'Проверить доску'),
  boardQuestion: line('Welche Karten auf dem Board kommen nicht voran? Nenne bis zu drei Fälle mit Beleg und nächstem Schritt. Sag, wenn der Grund offen ist.',
    'Which cards on the board are stuck? Give up to three examples with evidence and a next step. Say when the cause is unknown.',
    'Quelles cartes du tableau sont bloquées ? Donne trois exemples au maximum avec les sources et la prochaine étape. Signale les causes inconnues.',
    '看板上哪些卡片进展受阻？请给出最多三个例子、依据和下一步。原因不明确时请说明。',
    'Какие карточки на доске застряли? Приведи до трёх примеров с источником и следующим шагом. Укажи, если причина неизвестна.'),
  boardHint: line('Kartenauszüge können unvollständig sein. Prüfe die Quellen der Antwort.',
    'Card excerpts may be incomplete. Check the sources in the reply.',
    'Les extraits peuvent être incomplets. Vérifiez les sources de la réponse.',
    '卡片摘录可能不完整。请检查回复中的来源。', 'Выдержки из карточек могут быть неполными. Проверьте источники ответа.'),
  preview: line('Prüfe vor dem Senden die Karten in der Vorschau.',
    'Check the cards in the preview before sending.', 'Vérifiez les cartes dans l’aperçu avant l’envoi.',
    '发送前请核对预览中的卡片。', 'Перед отправкой проверьте карточки в предпросмотре.'),
  partial: line('Nur ein Teil des Boards ist sichtbar.', 'Only part of the board is visible.',
    'Une partie seulement du tableau est visible.', '仅显示部分看板。', 'Видна только часть доски.'),
  empty: line('Keine offenen Karten sichtbar.', 'No open cards are visible.', 'Aucune carte ouverte visible.',
    '没有可见的待处理卡片。', 'Открытые карточки не видны.'),
  models: line('Modellwahl prüfen', 'Review model choices', 'Vérifier les modèles', '检查模型选择', 'Проверить выбор моделей'),
  modelsQuestion: line('Wie kann ich je Spalte Modell und Denkstufe passend wählen? Nenne die belegte Einstellung, einen begründeten Vorschlag und offene Fragen. Frage bei fehlenden Angaben nach.',
    'How can I choose the model and reasoning effort for each column? State the evidenced settings, a recommendation with reasons and any open questions. Ask for missing details.',
    'Comment choisir le modèle et le niveau de réflexion par colonne ? Indique les réglages connus, une recommandation motivée et les questions en suspens. Demande les informations manquantes.',
    '如何为各列选择模型和推理强度？请列出有依据的当前设置、建议及理由，并询问缺失的信息。',
    'Как выбрать модель и глубину рассуждений для каждой колонки? Укажи известные настройки, обоснованную рекомендацию и уточни недостающие данные.'),
  modelsHint: line('Aktuelle Modelle und Denkstufen pro Spalte fehlen im Chat. Ergänze sie bei Bedarf.',
    'Current models and effort by column are not supplied. Add them if needed.',
    'Les modèles et niveaux de réflexion par colonne ne sont pas fournis. Ajoutez-les si nécessaire.',
    '聊天未提供各列的模型和推理强度，请按需补充。', 'Модели и глубина рассуждений по колонкам не передаются. При необходимости добавьте их.'),
  ideas: line('Ideen sichten', 'Review ideas', 'Trier les idées', '梳理创意', 'Разобрать идеи'),
  ideasQuestion: line('Wie kann ich die genannten Ideen für eine erste spielbare Runde ordnen? Trenne konkrete Schritte, Konzepte, mögliche Dubletten und Rückfragen. Fehlen Ideen oder Ziel, frage zuerst danach.',
    'How can I organize the ideas provided for a first playable round? Separate steps, concepts, possible duplicates and questions. Ask for the ideas or goal if missing.',
    'Comment organiser les idées fournies pour une première partie jouable ? Distingue étapes, concepts, doublons possibles et questions. Demande les idées ou le but si nécessaire.',
    '如何整理已提供的创意以实现首轮试玩？请区分步骤、概念、可能重复的内容和疑问。缺少创意或目标时请先询问。',
    'Как упорядочить указанные идеи для первого игрового раунда? Раздели шаги, концепции, возможные повторы и вопросы. Если нет идей или цели, сначала спроси о них.'),
  ideasHint: line('Die Sammlung wird nicht mitgesendet. Ergänze Beispiele oder wähle Ideen im Ideenraum aus.',
    'The collection is not sent. Add examples or select ideas in Ideas.',
    'La collection n’est pas envoyée. Ajoutez des exemples ou sélectionnez les idées dans leur espace.',
    '不会发送创意集。请补充示例或在创意空间中选择内容。', 'Коллекция не отправляется. Добавьте примеры или выберите идеи в разделе идей.'),
  repeats: line('Vorlagen vorschlagen', 'Suggest prompts', 'Suggérer des modèles', '建议提问模板', 'Предложить шаблоны'),
  repeatsQuestion: line('Wie kann ich wiederkehrende Anfragen als persönliche Vorlagen formulieren? Verwende nur die Beispiele, die ich hier ergänze. Lass sensible Details weg. Fehlen Beispiele, frage danach.',
    'How can I turn repeated requests into personal prompts? Use only examples I add here. Omit sensitive details. Ask for examples if missing.',
    'Comment transformer des demandes récurrentes en modèles personnels ? Utilise uniquement les exemples ajoutés ici. Omet les détails sensibles et demande des exemples s’il en manque.',
    '如何把重复的请求整理成个人提问模板？只使用我在此添加的示例，省略敏感信息。没有示例时请先询问。',
    'Как превратить повторяющиеся запросы в личные шаблоны? Используй только добавленные здесь примеры без конфиденциальных деталей. Если примеров нет, попроси их.'),
  repeatsHint: line('Keine automatische Suche in anderen Chats. Ergänze eigene Beispiele ohne vertrauliche Angaben.',
    'No search across other chats. Add your own examples without confidential information.',
    'Aucune recherche dans les autres discussions. Ajoutez vos exemples sans données confidentielles.',
    '不会搜索其他聊天。请补充自己的示例并移除敏感信息。', 'Другие чаты не просматриваются. Добавьте свои примеры без конфиденциальных данных.'),
};

export const managerPromptText = (language: LanguagePreference) => (key: keyof typeof words) => words[key][language];
