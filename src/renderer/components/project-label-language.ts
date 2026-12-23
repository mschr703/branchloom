import { PROJECT_LABEL_REFUSED, type LabelColor } from '../../shared/project-labels';
import { failureText } from '../failure-text';
import type { LanguagePreference } from '../language';
import { cardDiagnostic } from './card-panel-language';

const copy = {
  title: ['Alle Labels', 'All labels', 'Toutes les étiquettes', '所有标签', 'Все метки'],
  labels: ['Labels', 'Labels', 'Étiquettes', '标签', 'Метки'],
  search: ['Suchen oder neu eingeben', 'Search or type a new one', 'Rechercher ou saisir une nouvelle', '搜索或输入新标签', 'Найти или ввести новую'],
  fresh: ['Neues Label „{0}“', 'New label “{0}”', 'Nouvelle étiquette « {0} »', '新标签“{0}”', 'Новая метка «{0}»'],
  newLabel: ['Neues Label', 'New label', 'Nouvelle étiquette', '新标签', 'Новая метка'],
  create: ['Anlegen', 'Create', 'Créer', '创建', 'Создать'],
  name: ['Name', 'Name', 'Nom', '名称', 'Название'],
  color: ['Farbe', 'Color', 'Couleur', '颜色', 'Цвет'],
  empty: ['In diesem Projekt gibt es noch keine Labels.', 'This project has no labels yet.', 'Ce projet n’a pas encore d’étiquettes.', '此项目还没有标签。', 'В этом проекте пока нет меток.'],
  edit: ['{0} bearbeiten', 'Edit {0}', 'Modifier {0}', '编辑“{0}”', 'Изменить «{0}»'],
  remove: ['{0} löschen', 'Delete {0}', 'Supprimer {0}', '删除“{0}”', 'Удалить «{0}»'],
  save: ['Speichern', 'Save', 'Enregistrer', '保存', 'Сохранить'],
  saving: ['Wird gespeichert …', 'Saving …', 'Enregistrement …', '正在保存…', 'Сохранение…'],
  cancel: ['Abbrechen', 'Cancel', 'Annuler', '取消', 'Отмена'],
  close: ['Schließen', 'Close', 'Fermer', '关闭', 'Закрыть'],
  removeQuestion: ['„{0}“ löschen?', 'Delete “{0}”?', 'Supprimer « {0} » ?', '删除“{0}”？', 'Удалить «{0}»?'],
  removeLabel: ['Label löschen', 'Delete label', 'Supprimer l’étiquette', '删除标签', 'Удалить метку'],
  affected: ['Betroffen: {0}.', 'Affected: {0}.', 'Concerné : {0}.', '受影响：{0}。', 'Затронуто: {0}.'],
  affectedStored: ['Betroffen: {0}, davon {1} im Archiv oder Papierkorb.', 'Affected: {0}, {1} of them in the archive or trash.', 'Concerné : {0}, dont {1} dans les archives ou la corbeille.', '受影响：{0}，其中 {1} 张在归档或回收站中。', 'Затронуто: {0}, из них в архиве или корзине: {1}.'],
  removeEffect: ['Nur die Zuordnung entfällt. Die Karten selbst bleiben.', 'Only the assignment goes away. The cards themselves stay.', 'Seule l’attribution disparaît. Les cartes restent.', '只会移除标签关联，卡片本身会保留。', 'Исчезнет только привязка. Сами карточки останутся.'],
  evidence: ['Prüfungen und Freigaben an diesen Karten gelten danach als veraltet.', 'Checks and approvals on these cards then count as outdated.', 'Les vérifications et validations de ces cartes seront ensuite considérées comme périmées.', '这些卡片上的检查和批准随后会视为过期。', 'Проверки и согласования этих карточек после этого считаются устаревшими.'],
  readOnly: ['Hier stehen die freigegebenen Labels. Ändern können sie Owner und Projekt-Admins.', 'These are the shared labels. Owners and project admins can change them.', 'Voici les étiquettes partagées. Les propriétaires et administrateurs du projet peuvent les modifier.', '这里是已共享的标签。所有者和项目管理员可以更改。', 'Здесь показаны общие метки. Менять их могут владельцы и администраторы проекта.'],
  changed: ['Das hat sich inzwischen geändert. Hier steht der neue Stand. Prüfe ihn noch einmal.', 'This changed in the meantime. You now see the current state. Check it again.', 'Cela a changé entre-temps. Voici l’état actuel. Vérifiez-le encore une fois.', '内容已发生变化，现在显示的是最新状态。请再检查一次。', 'Данные успели измениться. Здесь показано новое состояние. Проверьте ещё раз.'],
  taken: ['Dieses Label gibt es schon.', 'This label already exists.', 'Cette étiquette existe déjà.', '此标签已存在。', 'Такая метка уже есть.'],
  limit: ['Ein Projekt kann höchstens 200 Labels haben. Lösche zuerst eines, das niemand mehr braucht.', 'A project can have at most 200 labels. Delete one that is no longer needed first.', 'Un projet peut avoir 200 étiquettes au maximum. Supprimez d’abord celle dont plus personne n’a besoin.', '每个项目最多 200 个标签。请先删除不再需要的标签。', 'В проекте может быть не более 200 меток. Сначала удалите ненужную.'],
  full: ['Mindestens eine Karte hat schon 12 Labels. Es wurde nichts geändert.', 'At least one card already has 12 labels. Nothing was changed.', 'Au moins une carte a déjà 12 étiquettes. Rien n’a été modifié.', '至少有一张卡片已有 12 个标签。未做任何更改。', 'Как минимум у одной карточки уже 12 меток. Ничего не изменено.'],
  assign: ['Labels …', 'Labels …', 'Étiquettes …', '标签…', 'Метки…'],
  assignTitle: ['Labels zuweisen', 'Assign labels', 'Attribuer des étiquettes', '分配标签', 'Назначить метки'],
  onSome: ['{0} von {1}', '{0} of {1}', '{0} sur {1}', '{0}/{1}', '{0} из {1}'],
  adds: ['Kommt dazu', 'Will be added', 'Sera ajoutée', '将添加', 'Добавится'],
  removes: ['Wird entfernt', 'Will be removed', 'Sera retirée', '将移除', 'Уберётся'],
  apply: ['Auf {0} anwenden', 'Apply to {0}', 'Appliquer à {0}', '应用到 {0}', 'Применить: {0}'],
  applied: ['Labels geändert: {0}', 'Labels changed: {0}', 'Étiquettes modifiées : {0}', '标签已更改：{0}', 'Метки изменены: {0}'],
  createOnly: ['Du kannst Labels anlegen und zuweisen. Umbenennen und löschen können Owner und Projekt-Admins.', 'You can create and assign labels. Owners and project admins can rename and delete them.', 'Vous pouvez créer et attribuer des étiquettes. Les propriétaires et administrateurs du projet peuvent les renommer et les supprimer.', '你可以创建和分配标签。所有者和项目管理员可以重命名和删除标签。', 'Вы можете создавать и назначать метки. Переименовывать и удалять их могут владельцы и администраторы проекта.'],
  emptyTeam: ['Für dieses Projekt ist noch kein Label freigegeben.', 'No label has been shared with this project yet.', 'Aucune étiquette n’est encore partagée dans ce projet.', '此项目尚未共享任何标签。', 'В этом проекте ещё нет общих меток.'],
  share: ['Für alle im Teamprojekt sichtbar', 'Visible to everyone in the team project', 'Visible par tous dans le projet d’équipe', '对团队项目中的所有人可见', 'Видна всем в командном проекте'],
  shareHint: ['Alle sehen dann den Namen, die Farbe und die Karten mit diesem Label. Owner und Projekt-Admins können es ändern und löschen.', 'Everyone then sees its name, its color and the cards that have it. Owners and project admins can change and delete it.', 'Tous voient alors son nom, sa couleur et les cartes qui la portent. Les propriétaires et administrateurs du projet peuvent la modifier et la supprimer.', '所有人都会看到其名称、颜色以及带有此标签的卡片。所有者和项目管理员可以更改和删除它。', 'Все увидят её название, цвет и карточки с ней. Владельцы и администраторы проекта смогут её изменить и удалить.'],
  sharedMark: ['Im Team sichtbar', 'Visible in the team', 'Visible dans l’équipe', '团队可见', 'Видна команде'],
  unsafe: ['Dieser Name enthält geschützten Text und lässt sich nicht mit dem Team teilen.', 'This name contains protected text and cannot be shared with the team.', 'Ce nom contient du texte protégé et ne peut pas être partagé avec l’équipe.', '此名称包含受保护的文本，无法与团队共享。', 'Это название содержит защищённый текст, им нельзя поделиться с командой.'],
  unavailable: ['Dieser Name lässt sich im Team nicht verwenden. Wähle einen anderen.', 'This name cannot be used in the team. Choose another one.', 'Ce nom ne peut pas être utilisé dans l’équipe. Choisissez-en un autre.', '此名称无法在团队中使用。请选择其他名称。', 'Это название нельзя использовать в команде. Выберите другое.'],
  sameTitle: ['Gleichnamige Labels', 'Labels with the same name', 'Étiquettes de même nom', '同名标签', 'Метки с одинаковым названием'],
  sameHint: ['Diese Trello-Labels heißen wie ein anderes Label. Beim Zusammenführen bekommen die Karten dessen Namen und Farbe.', 'These Trello labels share their name with another label. When merged, the cards get its name and color.', 'Ces étiquettes Trello portent le même nom qu’une autre. En les fusionnant, les cartes prennent son nom et sa couleur.', '这些 Trello 标签与另一个标签同名。合并后，卡片将使用该标签的名称和颜色。', 'Эти метки Trello называются так же, как другая метка. При объединении карточки получат её название и цвет.'],
  sameChoice: ['Trello-Label „{0}“ übernehmen', 'Import Trello label “{0}”', 'Importer l’étiquette Trello « {0} »', '导入 Trello 标签“{0}”', 'Импорт метки Trello «{0}»'],
  merge: ['Mit „{0}“ zusammenführen', 'Merge with “{0}”', 'Fusionner avec « {0} »', '与“{0}”合并', 'Объединить с «{0}»'],
  apart: ['Unter eigenem Namen übernehmen', 'Import under its own name', 'Importer sous un autre nom', '以其他名称导入', 'Импортировать под другим названием'],
  ownName: ['Eigener Name für „{0}“', 'Own name for “{0}”', 'Autre nom pour « {0} »', '“{0}”的新名称', 'Другое название для «{0}»'],
} satisfies Record<string, [string, string, string, string, string]>;

const colors: Record<LabelColor, [string, string, string, string, string]> = {
  default: ['Ohne Farbe', 'No color', 'Sans couleur', '无颜色', 'Без цвета'],
  red: ['Rot', 'Red', 'Rouge', '红色', 'Красный'],
  orange: ['Orange', 'Orange', 'Orange', '橙色', 'Оранжевый'],
  yellow: ['Gelb', 'Yellow', 'Jaune', '黄色', 'Жёлтый'],
  green: ['Grün', 'Green', 'Vert', '绿色', 'Зелёный'],
  blue: ['Blau', 'Blue', 'Bleu', '蓝色', 'Синий'],
  lilac: ['Lila', 'Lilac', 'Lilas', '淡紫色', 'Сиреневый'],
  pink: ['Rosa', 'Pink', 'Rose', '粉色', 'Розовый'],
};

const position: Record<LanguagePreference, number> = { de: 0, en: 1, fr: 2, 'zh-CN': 3, ru: 4 };

export const projectLabelText = (language: LanguagePreference) => (key: keyof typeof copy, ...values: (string | number)[]) =>
  copy[key][position[language]]!.replace(/\{(\d)\}/g, (_, index) => String(values[Number(index)] ?? ''));
export const labelColorName = (color: LabelColor, language: LanguagePreference) => colors[color][position[language]]!;

/** Whether the core refused because of a label, its name or too many on one card. */
export const isLabelProblem = (reason: unknown) => /PROJECT_LABEL_|Labels müssen|Höchstens 12 Labels/.test(failureText(reason));

export function labelProblem(reason: unknown, language: LanguagePreference): string {
  const text = failureText(reason);
  const key = (['changed', 'taken', 'limit', 'full', 'unsafe', 'unavailable'] as const).find(name => text.includes(PROJECT_LABEL_REFUSED[name]));
  return key ? projectLabelText(language)(key) : cardDiagnostic(language, text);
}
