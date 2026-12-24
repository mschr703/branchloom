import type { HandoffField } from '../../shared/run-handoff';
import { phraseBook, type Phrases } from '../phrase-book';

/** Keep the German wording in step with src/main/run-handoff.ts. */
const messages = {
  'Der Lauf ist noch nicht beendet.': ['The run has not ended yet.', 'L’exécution n’est pas encore terminée.', '运行尚未结束。', 'Запуск ещё не завершён.'],
  'Die Übergabe ist zu lang.': ['The handoff is too long.', 'La transmission est trop longue.', '交接内容过长。', 'Передача слишком длинная.'],
  'Ungültige Übergabe.': ['The handoff is not valid.', 'La transmission n’est pas valide.', '交接内容无效。', 'Недопустимая передача.'],
} satisfies Phrases;

export const handoffPhrases = phraseBook({
  Übergabe: ['Handoff', 'Transmission', '交接', 'Передача'],
  Lauf: ['Run', 'Exécution', '运行', 'Запуск'],
  Neu: ['New', 'Nouveau', '新增内容', 'Новое'],
  'Beim Weiterbauen wichtig': ['Good to know when building on it', 'À savoir pour la suite', '后续开发须知', 'Важно для продолжения'],
  'Geprüft, laut Agent': ['Checked, according to the agent', 'Vérifié, selon l’agent', '已检查（智能体自述）', 'Проверено, со слов агента'],
  Offen: ['Open', 'À faire', '尚待完成', 'Осталось сделать'],
  'Kein Bericht vom Agenten': ['No report from the agent', 'Aucun rapport de l’agent', '智能体没有留下报告', 'Отчёта от агента нет'],
  'Nicht abgeschlossen': ['Not finished', 'Non terminée', '运行未完成', 'Не завершён'],
  'Lauf ist noch nicht beendet': ['The run has not ended yet', 'L’exécution est encore en cours', '运行尚未结束', 'Запуск ещё идёт'],
  'Von dir geändert': ['Changed by you', 'Modifiée par vous', '由你修改', 'Изменено вами'],
  'Von einer Person geändert': ['Changed by a person', 'Modifiée par une personne', '已由他人修改', 'Изменено человеком'],
  'Commit {0}': ['Commit {0}', 'Commit {0}', '提交 {0}', 'Коммит {0}'],
  'Kein neuer Commit': ['No new commit', 'Aucun nouveau commit', '没有新提交', 'Новых коммитов нет'],
  'Änderungen ohne Commit': ['changes without a commit', 'modifications sans commit', '有未提交的更改', 'есть изменения без коммита'],
  '{0} {0|Datei|Dateien} geändert': ['{0} {0|file|files} changed', '{0} {0|fichier modifié|fichiers modifiés}', '更改了 {0} 个文件', 'изменено {0} {0|файл|файла|файлов}'],
  '{0} (+{1} −{2})': ['{0} (+{1} −{2})', '{0} (+{1} −{2})', '{0}（+{1} −{2}）', '{0} (+{1} −{2})'],
  'Im Ordner lagen schon vorher Änderungen': ['the folder already held changes before', 'le dossier contenait déjà des modifications', '文件夹中此前已有更改', 'в папке уже были изменения'],
  'und {0} weitere': ['and {0} more', 'et {0} de plus', '另有 {0} 个', 'и ещё {0}'],
  'Der nächste Lauf dieser Karte bekommt diese Übergabe als ungeprüfte Angabe mit.': ['The next run of this card receives this handoff as unverified information.', 'La prochaine exécution de cette carte recevra cette transmission comme information non vérifiée.', '此卡片的下一次运行会收到这份交接内容，并注明未经核实。', 'Следующий запуск этой карточки получит эту передачу как непроверенные сведения.'],
  'Auf dem Gerät mit dem Projekt': ['On the device with the project', 'Sur l’appareil qui contient le projet', '在存放项目的设备上', 'На устройстве с проектом'],
  'Vor dem Umzug auf dem Gerät des Owners': ['Before the move, on the owner’s device', 'Avant le transfert, sur l’appareil du propriétaire', '迁移之前，在所有者的设备上', 'До переноса, на устройстве владельца'],
  'Berichte dieser Karte können im Team alle lesen, die im Projekt Agenten starten dürfen.': ['Everyone in the team who may start agents in the project can read reports of this card.', 'Dans l’équipe, toute personne autorisée à démarrer des agents dans le projet peut lire les rapports de cette carte.', '团队中有权在项目中启动智能体的人都可以阅读此卡片的报告。', 'Отчёты этой карточки могут читать все в команде, кому разрешено запускать агентов в проекте.'],
  'Das ist die letzte Nachricht des Agenten. Sie bleibt auf diesem Gerät, solange du sie nicht änderst.': ['This is the agent’s last message. It stays on this device as long as you do not change it.', 'C’est le dernier message de l’agent. Il reste sur cet appareil tant que vous ne le modifiez pas.', '这是智能体的最后一条消息。只要你不修改，它就只保留在此设备上。', 'Это последнее сообщение агента. Оно остаётся на этом устройстве, пока вы его не измените.'],
  Ändern: ['Change', 'Modifier', '修改', 'Изменить'],
  Löschen: ['Delete', 'Supprimer', '删除', 'Удалить'],
  Speichern: ['Save', 'Enregistrer', '保存', 'Сохранить'],
  Abbrechen: ['Cancel', 'Annuler', '取消', 'Отмена'],
  '{0} von {1} Zeichen': ['{0} of {1} characters', '{0} caractères sur {1}', '{0} / {1} 个字符', 'Символов: {0} из {1}'],
  'Text dieser Übergabe löschen? Der nächste Lauf bekommt dann nur noch die Angaben aus Git.': ['Delete the text of this handoff? The next run then only receives the facts from Git.', 'Supprimer le texte de cette transmission ? La prochaine exécution ne recevra alors que les informations de Git.', '删除这份交接的文字？下一次运行将只收到来自 Git 的信息。', 'Удалить текст этой передачи? Следующий запуск получит только сведения из Git.'],
}, messages);

export const handoffLabels = { new: 'Neu', use: 'Beim Weiterbauen wichtig', checked: 'Geprüft, laut Agent', open: 'Offen' } as const satisfies Record<HandoffField, keyof typeof handoffPhrases.book>;
export const useHandoffText = handoffPhrases.useText;
