import { phraseBook } from '../phrase-book';
import { savedQueueMessages } from './queue-message-language';

/** An independent review looked at a version of a card and did not release it. */
export const reviewRefusalText = phraseBook({
  'Nicht freigegeben': ['Not released', 'Non validé', '未通过审查', 'Не одобрено'],
  'Antwort der unabhängigen Prüfung': ['Answer of the independent review', 'Réponse de la revue indépendante', '独立审查的答复', 'Ответ независимой проверки'],
  '{0} hat diese Fassung nicht freigegeben.': ['{0} did not release this version.', '{0} n’a pas validé cette version.', '{0} 未放行此版本。', '{0}: эта версия не одобрена.'],
  'Die unabhängige Prüfung hat diese Fassung nicht freigegeben.': savedQueueMessages['Die unabhängige Prüfung hat diese Fassung nicht freigegeben.'],
  'Der Agent aus „{0}“ bekommt diese Punkte. Danach wird die neue Fassung geprüft.': [
    'The agent of “{0}” gets these points. After that, the new version is reviewed.',
    'L’agent de « {0} » reçoit ces points. La nouvelle version est ensuite vérifiée.',
    '“{0}”的智能体会收到这些要点，之后会检查新版本。',
    'Агент шага «{0}» получит эти замечания. Затем будет проверена новая версия.'],
  'Vor der Prüfung darf hier kein Agent Dateien ändern. Bessere selbst nach und lass dann erneut prüfen.': [
    'No agent before the review may change files here. Correct it yourself, then have it reviewed again.',
    'Avant la revue, aucun agent n’a le droit de modifier des fichiers ici. Corrigez vous-même, puis faites vérifier à nouveau.',
    '审查之前没有可以修改文件的智能体。请自行修改，然后重新检查。',
    'До проверки здесь ни один агент не может менять файлы. Исправьте сами и отправьте на проверку снова.'],
});
