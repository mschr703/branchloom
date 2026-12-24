import { phraseBook } from '../phrase-book';

export const projectConflictText = phraseBook({
  'Karten mit gleichen Dateien': ['Cards with the same files', 'Cartes avec les mêmes fichiers', '更改相同文件的卡片', 'Карточки с одинаковыми файлами'],
  '„{0}“ und „{1}“ ändern dieselbe Datei.': ['“{0}” and “{1}” change the same file.', '« {0} » et « {1} » modifient le même fichier.', '“{0}”和“{1}”正在更改同一个文件。', '«{0}» и «{1}» меняют один и тот же файл.'],
  '„{0}“ und „{1}“ ändern {2} gleiche Dateien.': ['“{0}” and “{1}” change {2} of the same files.', '« {0} » et « {1} » modifient {2} fichiers en commun.', '“{0}”和“{1}”正在更改 {2} 个相同的文件。', '«{0}» и «{1}» меняют одни и те же файлы: {2}.'],
  'Mehrere Karten ändern gleiche Dateien.': ['Several cards change the same files.', 'Plusieurs cartes modifient les mêmes fichiers.', '多张卡片正在更改相同的文件。', 'Несколько карточек меняют одни и те же файлы.'],
  '„{0}“ arbeitet mit einem älteren Stand des Projekts.': ['“{0}” works with an older version of the project.', '« {0} » travaille sur une version plus ancienne du projet.', '“{0}”正在使用较旧的项目版本。', '«{0}» работает со старой версией проекта.'],
  '{0} Karten arbeiten mit einem älteren Stand des Projekts.': ['{0} cards work with an older version of the project.', '{0} cartes travaillent sur une version plus ancienne du projet.', '{0} 张卡片正在使用较旧的项目版本。', 'Со старой версией проекта работают карточки: {0}.'],
  'Ob Karten gleiche Dateien ändern, konnte nicht geprüft werden.': ['Could not check whether cards change the same files.', 'Impossible de vérifier si des cartes modifient les mêmes fichiers.', '无法检查卡片是否更改了相同的文件。', 'Не удалось проверить, меняют ли карточки одни и те же файлы.'],
  'Ansehen': ['View', 'Voir', '查看', 'Подробнее'],
  'und': ['and', 'et', '和', 'и'],
  'und {0} weitere': ['and {0} more', 'et {0} de plus', '另有 {0} 个', 'и ещё {0}'],
  'Die Agenten arbeiten getrennt weiter. Haben beide dieselbe Stelle geändert, gibt es beim Übernehmen der zweiten Karte einen Konflikt.': ['The agents go on separately. If both changed the same place, taking over the second card leads to a conflict.', 'Les agents continuent séparément. S’ils ont modifié le même endroit, l’intégration de la deuxième carte provoque un conflit.', '智能体会继续各自工作。如果两者更改了同一处，采用第二张卡片时会出现冲突。', 'Агенты продолжают работать отдельно. Если оба изменили одно и то же место, при принятии второй карточки возникнет конфликт.'],
  '{0} {0|neuere Datei betrifft|neuere Dateien betreffen} diese Karte': ['{0} newer {0|file affects|files affect} this card', '{0} {0|fichier plus récent concerne|fichiers plus récents concernent} cette carte', '{0} 个较新的文件与此卡片有关', 'Новых файлов, которые касаются этой карточки: {0}'],
  'Bisher betrifft nichts davon diese Karte': ['Nothing of it affects this card so far', 'Rien de cela ne concerne cette carte pour l’instant', '目前都与此卡片无关', 'Пока ничего из этого не касается этой карточки'],
  'Öffne eine Karte, um sie auf den neuen Stand zu bringen.': ['Open a card to bring it up to date.', 'Ouvrez une carte pour la mettre à jour.', '打开卡片即可将其更新到最新版本。', 'Откройте карточку, чтобы обновить её.'],
  'Nicht geprüft': ['Not checked', 'Non vérifiées', '未检查', 'Не проверены'],
  'Geprüft um {0}. Von Git ignorierte Dateien zählen nicht mit.': ['Checked at {0}. Files ignored by Git do not count.', 'Vérifié à {0}. Les fichiers ignorés par Git ne comptent pas.', '检查时间：{0}。不包括 Git 忽略的文件。', 'Проверено в {0}. Файлы, которые игнорирует Git, не учитываются.'],
  'Prüfe…': ['Checking…', 'Vérification…', '正在检查…', 'Проверка…'],
  'Erneut prüfen': ['Check again', 'Revérifier', '重新检查', 'Проверить снова'],
});
