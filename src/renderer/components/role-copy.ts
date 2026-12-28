import type { ToolChoice } from '../../shared/custom-roles';
import type { LanguagePreference } from '../language';

const copy = {
  title: ["Eigene Rollen","Custom roles","Rôles personnalisés","自定义角色","Свои роли"],
  new: ["Rolle erstellen","Create role","Créer un rôle","创建角色","Создать роль"],
  add: ["Eigene Rolle","New role","Nouveau rôle","新角色","Новая роль"],
  name: ["Rollenname","Role name","Nom du rôle","角色名称","Название роли"],
  agent: ["Agent und Modell","Agent and model","Agent et modèle","智能体与模型","Агент и модель"],
  opinionScope: ["Modell und Denkstufe gelten nur für die Einschätzung dieser Rolle am Board.","Model and reasoning effort apply only to this role’s opinion on the board.","Le modèle et le niveau de réflexion concernent uniquement l’avis de ce rôle sur le tableau.","模型和推理强度仅用于此角色在看板上提供的意见。","Модель и уровень рассуждения применяются только к мнению этой роли на доске."],
  noOpinion: ["Dieses Profil unterstützt keine Einschätzung am Board.","This profile cannot give an opinion on the board.","Ce profil ne peut pas donner d’avis sur le tableau.","此配置无法在看板上提供意见。","Этот профиль не может давать заключения на доске."],
  resetLevel: ["Modell und Denkstufe zurücksetzen","Reset model and reasoning effort","Réinitialiser le modèle et le niveau de réflexion","重置模型和推理强度","Сбросить модель и уровень рассуждения"],
  choose: ["Agent wählen","Choose an agent","Choisir un agent","选择智能体","Выберите агента"],
  instructions: ["Auftrag","Assignment","Mission","任务说明","Задание"],
  mode: ["Einsatz","When to use","Utilisation","使用时机","Применение"],
  manual: ["Manuell · direkter Kartenstart","Manual · direct card runs","Manuel · lancement direct","手动 · 直接启动卡片","Вручную · прямой запуск"],
  context: ["Auch in Workflows","Include workflow runs","Aussi dans les workflows","也用于工作流","Включая процессы"],
  required: ["Verpflichtend · Git-Übernahme prüfen","Required · check Git adoption","Obligatoire · vérifier l’intégration Git","必需 · 检查 Git 合并","Обязательная проверка Git"],
  requiredNote: ["Für jede Git-Übernahme in diesem Projekt müssen der Integrationstest und alle unten gewählten Prüfungen für den aktuellen Stand bestanden sein.","Every Git adoption in this project requires a passing integration test and all selected checks on the current revision.","Chaque intégration Git du projet exige un test réussi et les preuves choisies pour la version actuelle.","此项目的每次 Git 合并都需要通过集成测试和所选的版本检查。","Для каждого принятия в Git нужны успешный тест интеграции и все указанные проверки текущей версии."],
  advice: ["Fachfragen des Managers","Manager consultations","Consultations du responsable","主管咨询","Запросы менеджера"],
  off: ["Aus","Off","Désactivé","关闭","Выкл."],
  tools: ["Prüfbelege","Check evidence","Preuves de contrôle","检查证据","Подтверждения"],
  proof: ["Abnahmekriterien und Browser-QA","Criteria and browser QA","Critères et tests du navigateur","验收条件和浏览器测试","Критерии и тесты браузера"],
  replay: ["Aufgezeichnete Nutzertests","Recorded user tests","Tests utilisateur enregistrés","已记录的用户测试","Записанные тесты"],
  skills: ["Aktivierte Skills","Enabled skills","Compétences activées","启用的技能","Активные навыки"],
  qa: ["Qualität","Quality","Qualité","质量","Качество"],
  design: ["Design","Design","Design","设计","Дизайн"],
  disclosure: ["Datenschutz und Sicherheit","Privacy and security","Confidentialité et sécurité","隐私与安全","Защита данных"],
  architecture: ["Architektur","Architecture","Architecture","架构","Архитектура"],
  template: ["Vorlage","Template","Modèle","模板","Шаблон"],
  user: ["Nutzertester","User tester","Testeur utilisateur","用户测试员","Пользователь"],
  verifier: ["Prüfer","Verifier","Vérificateur","验证员","Проверяющий"],
  userTask: ["Prüfe den Ablauf aus Sicht eines Erstnutzers. Beschreibe Schritte, Erwartung, Beobachtung und Hindernisse. Nenne fehlende Belege.","Try the flow as a first-time user. Record steps, expectations, observations, obstacles and missing evidence.","Tester le parcours en tant que débutant. Décrire étapes, attentes, observations, obstacles et preuves manquantes.","以新用户身份测试流程。记录步骤、预期、观察、障碍和缺少的证据。","Пройди путь новичка. Укажи шаги, ожидания, результаты, препятствия и недостающие доказательства."],
  verifyTask: ["Vergleiche Anforderungen, Änderungen und Tests. Prüfe Übergänge zu anderen Karten und nenne konkrete Befunde sowie ungetestete Fälle.","Compare requirements, changes and tests. Check dependencies and report findings and untested cases.","Comparer les exigences, modifications et tests. Signaler les dépendances, problèmes et cas non testés.","比较需求、更改和测试。检查依赖项并列出问题和未测试的情况。","Сопоставь требования, изменения и тесты. Проверь зависимости, укажи ошибки и непроверенные случаи."],
  empty: ["Zuerst ein Agentenprofil aktivieren.","Enable an agent profile first.","Activez un profil d’agent.","请先启用智能体配置。","Сначала включите профиль агента."],
  help: ["Pro Agentenprofil eine Rolle in diesem Projekt. Der Auftrag gilt auf diesem Gerät und erteilt keine zusätzlichen Rechte.","One role per profile in this project. Assignments are local to this device and grant no additional access.","Un rôle par profil et par projet. Les missions restent sur cet appareil sans ajouter de droits.","此项目每个配置对应一个角色。仅在此设备上生效，不增加权限。","Одна роль на профиль проекта. Только для этого устройства, без новых прав."],
  save: ["Speichern","Save","Enregistrer","保存","Сохранить"],
  remove: ["Entfernen","Remove","Retirer","移除","Удалить"],
  cancel: ["Abbrechen","Cancel","Annuler","取消","Отмена"],
  error: ["Rollen konnten nicht aktualisiert werden. Prüfe Profil, Namen und Zugriffsrechte.","Unable to update roles. Check the profile, name and project access.","Échec. Vérifiez le profil, le nom et les droits.","无法更新角色。请检查配置、名称和权限。","Проверьте профиль, имя и доступ к проекту."],
  retry: ["Neu laden","Reload","Actualiser","重新加载","Обновить"],
  unavailable: ["Profil fehlt","Profile unavailable","Profil indisponible","配置不可用","Нет профиля"],
} as const;

export const roleCopy = (language: LanguagePreference) =>
  (key: keyof typeof copy) => copy[key][({de:0, en:1, fr:2,'zh-CN':3, ru:4} as const)[language]];

/** Ready-made jobs. The catalog offers them and the form fills them in. */
export const roleTemplates = { user: { mission: 'userTask', tool: 'replay' }, verifier: { mission: 'verifyTask', tool: 'proof' } } as const satisfies
  Record<string, { mission: keyof typeof copy; tool: ToolChoice }>;
export type RoleTemplate = keyof typeof roleTemplates;
/** A role keeps the name of the language it was saved in. */
export const usesTemplate = (roles: { name: string }[], template: RoleTemplate) =>
  roles.some(role => copy[template].some(name => name.toLowerCase() === role.name.toLowerCase()));
