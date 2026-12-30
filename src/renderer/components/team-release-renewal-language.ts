import { phraseBook } from '../phrase-book';

export const renewalText = phraseBook({
  'Aktuellen Stand prüfen': ['Review current version', 'Vérifier la version actuelle', '检查当前版本', 'Проверить текущую версию'],
  'Prüfe auf der Vorgängerkarte unter „Prüfer“, ob „Funktion“ neu und unabhängig bestätigt wurde.': [
    'On the prerequisite card, check Reviewers for a fresh, independent Functionality approval.',
    'Sur la carte précédente, vérifiez sous « Vérificateurs » que « Fonctionnement » a été revalidé indépendamment.',
    '请在前置卡片的“审核员”下，确认“功能”已重新通过独立审核。',
    'В разделе «Проверяющие» предыдущей карточки убедитесь, что «Функции» прошли новую независимую проверку.'],
  'Stand wird geprüft …': ['Checking version…', 'Vérification en cours…', '正在检查版本…', 'Проверяем версию…'],
  'Freigabe für „{0}“': ['Approval for “{0}”', 'Validation pour « {0} »', '为“{0}”放行', 'Разрешение для «{0}»'],
  'Die Vorgängerkarte braucht seit der Rechteänderung eine neue unabhängige Pflichtprüfung. Wer die frühere Fassung erstellt hat, darf diese Prüfung nicht bestätigen.': [
    'The prerequisite needs a new independent review after the permissions change. The author of the earlier version cannot sign off on it.',
    'Après la modification des droits, la carte précédente doit faire l’objet d’un nouveau contrôle indépendant. La personne qui a créé la version précédente ne peut pas le valider.',
    '权限变更后，前置卡片必须重新接受独立审核。上一版本的作者不能批准此审核。',
    'После изменения прав нужна новая независимая проверка предыдущей карточки. Автор прежней версии не может её подтвердить.'],
  'Prüfe die aktuellen Dateien von „{0}“ in diesem Ordner.': ['Review the current files for “{0}” in this folder.',
    'Vérifiez les fichiers actuels de « {0} » dans ce dossier.', '请在此文件夹中检查“{0}”的当前文件。', 'Проверьте текущие файлы «{0}» в этой папке.'],
  'Teamstand {0}': ['Team version {0}', 'Version de l’équipe {0}', '团队版本 {0}', 'Версия команды {0}'],
  'Ich habe diese Dateien im angezeigten Stand geprüft.': ['I reviewed these files at the version shown.',
    'J’ai vérifié ces fichiers dans la version indiquée.', '我已检查所示版本中的这些文件。', 'Я проверил эти файлы в указанной версии.'],
  'Die Freigabe gilt nur für diese Folgekarte. Es startet kein Agent.': ['Approval applies only to this dependent card. No agent will start.',
    'La validation concerne uniquement cette carte dépendante. Aucun agent ne démarrera.', '仅放行此后续卡片，不会启动任何智能体。', 'Разрешение касается только этой зависимой карточки. Агенты не запустятся.'],
  'Nur diese Karte freigeben': ['Approve for this card only', 'Valider pour cette carte uniquement', '仅放行此卡片', 'Разрешить только для этой карточки'],
  'Abbrechen': ['Cancel', 'Annuler', '取消', 'Отмена'],
  'Öffne unter „Team → Mitglieder“ den aktuellen Teamstand in einer vollständigen, unveränderten Kopie. Alle genannten Dateien müssen dort vorhanden sein.': [
    'Under Team → Members, open a complete, unchanged copy of the current team version. It must contain all the listed files.',
    'Dans « Équipe → Membres », ouvrez une copie complète et intacte de la version actuelle de l’équipe. Tous les fichiers indiqués doivent y figurer.',
    '请在“团队 → 成员”中打开当前团队版本的完整、未修改副本，其中必须包含列出的所有文件。',
    'В разделе «Команда → Участники» откройте полную неизменённую копию текущей версии команды. В ней должны быть все перечисленные файлы.'],
  'Öffne die Vorgängerkarte und prüfe den zugehörigen Schritt im Workflow erneut.': [
    'Open the prerequisite card and review its workflow step again.', 'Ouvrez la carte précédente et vérifiez à nouveau son étape dans le flux.',
    '请打开前置卡片，重新检查对应的工作流步骤。', 'Откройте предыдущую карточку и ещё раз проверьте соответствующий шаг процесса.'],
  'Prüfe den gewählten Branch beider Karten. Für eine Karte mit eigenem Branch lässt sich der gemeinsame Teamstand hier nicht bestätigen.': [
    'Check the selected branch on both cards. You cannot confirm the shared team version here for a card with its own branch.',
    'Vérifiez la branche des deux cartes. Il est impossible de confirmer ici la version commune pour une carte ayant sa propre branche.',
    '请检查两张卡片所选的分支。对于使用独立分支的卡片，无法在此确认团队的共享版本。',
    'Проверьте выбранные ветки обеих карточек. Для карточки с собственной веткой здесь нельзя подтвердить общую версию команды.'],
  'Öffne die Vorgängerkarte und prüfe die Team-Absprache vor dem nächsten Lauf.': [
    'Open the prerequisite card and review the team agreement before the next run.',
    'Ouvrez la carte précédente et vérifiez l’accord d’équipe avant la prochaine exécution.',
    '请打开前置卡片，在下次运行之前检查团队约定。', 'Откройте предыдущую карточку и проверьте договорённость команды до следующего запуска.'],
  'Die Folgekarte bleibt gesperrt. Prüfe die unabhängige QA „Funktion“ auf der Vorgängerkarte. Kläre offene Fragen im Kartengespräch.': [
    'The dependent card remains blocked. Check the independent Functionality QA review on the prerequisite card. Discuss any open questions in the card chat.',
    'La carte dépendante reste bloquée. Vérifiez le contrôle indépendant « Fonctionnement » sur la carte précédente. Discutez des questions en suspens dans la carte.',
    '后续卡片仍处于阻塞状态。请检查前置卡片上的独立“功能”审核，并在卡片对话中讨论未解决的问题。', 'Зависимая карточка остаётся заблокированной. Проверьте независимую оценку функций на предыдущей карточке. Обсудите оставшиеся вопросы в чате карточки.'],
});
