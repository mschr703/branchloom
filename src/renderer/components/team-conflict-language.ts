import { phraseBook } from '../phrase-book';

export const comparisonText = phraseBook({
  'Vorschläge vergleichen': ['Compare proposals', 'Comparer les propositions', '比较方案', 'Сравнить предложения'],
  'Einschränkung': ['Constraint', 'Contrainte', '限制', 'Ограничение'],
  'Erwartete Folge laut Agent': ['Impact expected by the agent', 'Conséquence prévue par l’agent', '智能体预计的影响', 'Ожидаемое последствие по оценке агента'],
  'Erwartete Folgen laut Agenten': ['Impacts expected by the agents', 'Conséquences prévues par les agents', '各智能体预计的影响', 'Ожидаемые последствия по оценкам агентов'],
  'Empfehlung · {0}': ['Recommendation · {0}', 'Recommandation · {0}', '建议 · {0}', 'Рекомендация · {0}'],
  'Laut Agent bleibt damit der gemessene Anschluss erhalten. Prüft den Vorschlag noch in der Praxis.': [
    'The agent expects this to preserve the measured connection. Test the proposal in practice.',
    'Selon l’agent, cette option conserve le raccordement mesuré. Testez la proposition en pratique.',
    '智能体认为此方案能保留已测量的连接点。还需实际测试该方案。',
    'По оценке агента, этот вариант сохраняет измеренный стык. Проверьте предложение на практике.'],
  'Die Wahl bleibt offen. Die Belege reichen für keinen der beiden Vorschläge aus.': [
    'The choice remains open. There is too little evidence to favor either proposal.',
    'Le choix reste ouvert. Les éléments disponibles ne permettent de privilégier aucune proposition.',
    '尚未选定方案。现有证据不足以推荐其中任何一个方案。',
    'Выбор остаётся открытым. Данных недостаточно, чтобы отдать предпочтение одному из вариантов.'],
  'Diese Frage enthält keine Prüfbelege. Vergleicht beide Vorschläge vor der Wahl.': [
    'This question includes no test evidence. Compare both proposals before choosing.',
    'Cette question ne contient aucun résultat de vérification. Comparez les deux propositions avant de choisir.',
    '此问题未附验证依据。选择前请比较两个方案。', 'В вопросе нет результатов проверок. Сравните оба предложения перед выбором.'],
  'Für den Anschluss fehlen vergleichbare Messungen.': [
    'No comparable measurements are available for this connection.', 'Il manque des mesures comparables pour ce raccordement.',
    '该连接缺少可比较的测量数据。', 'Для соединения не хватает сопоставимых замеров.'],
  'Beide Messdateien passen zum vereinbarten Anschluss.': [
    'Both measurement files match the agreed connection.', 'Les deux fichiers de mesures correspondent au raccordement convenu.',
    '两个测量文件都与约定的连接点一致。', 'Оба файла замеров соответствуют согласованному соединению.'],
  'Mindestens eine Messung weicht vom vereinbarten Anschluss ab.': [
    'At least one measurement differs from the agreed connection.', 'Au moins une mesure diffère du raccordement convenu.',
    '至少一项测量结果与约定的连接点不一致。', 'Хотя бы один замер расходится с согласованным соединением.'],
  'Gleiche Maße belegen keine Testfahrt.': [
    'Matching dimensions do not prove a test run.', 'Des mesures identiques ne prouvent aucun essai.',
    '尺寸一致不代表已试运行。', 'Совпадение размеров не доказывает, что был пробный заезд.'],
  'Für den bisherigen Stand liegt kein gemeinsamer Test vor.': [
    'There is no joint test result for the current work.', 'Aucun résultat de test commun pour la version actuelle.',
    '当前版本没有联合测试结果。', 'Для текущей версии нет результатов совместной проверки.'],
  'Der gemeinsame Test des bisherigen Stands war erfolgreich.': [
    'The current work passed the joint test.', 'La version actuelle a réussi le test commun.',
    '当前版本已通过联合测试。', 'Текущая версия прошла совместную проверку.'],
  'Der gemeinsame Test des bisherigen Stands ist fehlgeschlagen.': [
    'The current work failed the joint test.', 'La version actuelle a échoué au test commun.',
    '当前版本未通过联合测试。', 'Текущая версия не прошла совместную проверку.'],
  'Nur die abhängigen Schritte warten.': ['Only dependent steps must wait.', 'Seules les étapes dépendantes attendent.', '仅暂停相关步骤。', 'Ждут только зависимые этапы.'],
  'Die Projektleitung muss die geänderte Absprache bestätigen.': [
    'A project lead must confirm the new agreement.', 'La direction du projet doit confirmer le nouvel accord.',
    '项目负责人须确认新约定。', 'Изменённую договорённость должен подтвердить руководитель проекта.'],
  'Der Stand hat sich geändert. Prüft beide Vorschläge erneut.': [
    'Things have changed. Review both proposals again.', 'Le contexte a changé. Réexaminez les deux propositions.',
    '情况有变。请重新检查两个方案。', 'Условия изменились. Снова проверьте оба варианта.'],
  'Für beide Themen müssen dieselben Personen zuständig sein.': [
    'Both topics need the same decision makers.', 'Les mêmes personnes doivent décider des deux sujets.',
    '两个主题须由相同人员负责。', 'За обе темы должны отвечать одни и те же люди.'],
  'Das Team sieht beide Vorschläge und ihre erwarteten Folgen. Der Beschluss enthält die gewählte Begründung.': [
    'The team sees both proposals and their expected impacts. The decision includes the chosen rationale.',
    'L’équipe voit les deux propositions et leurs conséquences prévues. La décision inclut le motif retenu.',
    '团队将看到两个方案及其预期影响。决定包含所选方案的理由。', 'Команда увидит оба варианта и ожидаемые последствия. В решение войдёт обоснование выбранного варианта.'],
  'Gemeinsame Frage vorlegen': ['Submit shared question', 'Soumettre la question commune', '提交共同问题', 'Задать общий вопрос'],
  'Thema für {0}': ['Topic for {0}', 'Sujet de {0}', '{0} 的主题', 'Тема для {0}'],
  'Beschlossen · {0}': ['Decided · {0}', 'Décision · {0}', '已决定 · {0}', 'Решение · {0}'],
});
