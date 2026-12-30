import { deviceManagerErrors as codes } from '../../shared/device-manager';
import { failureText } from '../failure-text';
import type { LanguagePreference } from '../language';
import { coreFailure } from '../phrase-book';
import { teamFailure } from '../team-failure';

const copy = {
  reviewers: ['Prüfer', 'Reviewers', 'Vérificateurs', '审核员', 'Проверяющие'],
  plan: ['Prüfer vormerken', 'Plan reviews', 'Prévoir des vérifications', '安排审核', 'Назначить проверяющих'],
  hint: ['Auf Karte ziehen oder anklicken', 'Drag to a card or click', 'Glisser sur une carte ou cliquer', '拖到卡片上或点击', 'Перетащите на карточку или нажмите'],
  assign: ['Vormerken', 'Assign', 'Prévoir', '安排', 'Назначить'],
  add: ['Prüfer hinzufügen', 'Add reviewer', 'Ajouter un vérificateur', '添加审核员', 'Добавить проверяющего'],
  ideas: ['Vorschläge', 'Suggestions', 'Suggestions', '建议', 'Предложения'],
  reason: ['Die Vorschläge basieren auf dem Kartentext. Du entscheidest, welche du übernimmst.', 'Suggestions come from card text. You choose which to accept.', 'Ces suggestions se basent sur le texte des cartes. Vous choisissez lesquelles retenir.', '建议基于卡片内容。由你决定是否采纳。', 'Предложения основаны на тексте карточек. Вы решаете, какие принять.'],
  noIdeas: ['Keine offenen Vorschläge.', 'No pending suggestions.', 'Aucune suggestion en attente.', '没有待处理的建议。', 'Нет новых предложений.'],
  visual: ['Die Karte nennt visuelle Änderungen. Prüfe, ob sie zur bestehenden Gestaltung passen.', 'The card mentions visual changes. Check for consistency with the existing design.', 'La carte évoque des modifications visuelles. Vérifiez la cohérence avec le design existant.', '卡片提到视觉变化。请检查是否与现有设计一致。', 'В карточке упомянуты визуальные изменения. Сверьте их с текущим дизайном.'],
  interaction: ['Die Karte beschreibt eine Bedienaktion. Prüfe, ob der nächste Schritt verständlich ist.', 'The card describes an interaction. Check whether the next step is clear.', 'La carte décrit une interaction. Vérifiez si la suite est claire.', '卡片描述了交互操作。请检查后续步骤是否清晰。', 'В карточке описано действие пользователя. Проверьте, понятен ли следующий шаг.'],
  contract: ['Die Karte erwähnt eine Schnittstelle oder einen Ablauf. Prüfe, ob die Teile zusammenarbeiten.', 'The card mentions an interface or workflow. Check that the parts work together.', 'La carte évoque une interface ou un processus. Vérifiez leur fonctionnement commun.', '卡片提到了接口或流程。请检查各部分是否能正常配合。', 'В карточке упомянут интерфейс или процесс. Проверьте работу компонентов вместе.'],
  access: ['Die Karte berührt sensible Daten oder Zugriffsrechte. Prüfe, wer welche Aktionen ausführen darf.', 'The card involves sensitive data or permissions. Check who can take each action.', 'La carte concerne des données sensibles ou des droits. Vérifiez qui peut effectuer chaque action.', '卡片涉及敏感数据或权限。请检查谁有权执行各项操作。', 'В карточке упомянуты конфиденциальные данные или права доступа. Проверьте разрешения.'],
  design: ['Design', 'Design', 'Design', '设计', 'Дизайн'],
  ux: ['Nutzertest', 'Usability', 'Ergonomie', '用户测试', 'Удобство'],
  qa: ['Funktion', 'Functionality', 'Fonctionnement', '功能', 'Функции'],
  security: ['Sicherheit', 'Security', 'Sécurité', '安全', 'Безопасность'],
  custom: ['Eigene Rolle', 'Custom role', 'Rôle personnalisé', '自定义角色', 'Своя роль'],
  planned: ['Vorgemerkt', 'Planned', 'Prévu', '已安排', 'Запланировано'],
  ready: ['Bereit', 'Ready', 'Prêt', '就绪', 'Готово'],
  approved: ['Geprüft', 'Approved', 'Validé', '已确认', 'Проверено'],
  stale: ['Erneut prüfen', 'Review again', 'À revérifier', '需要复查', 'Проверить заново'],
  assigned: ['Zugewiesen', 'Assigned', 'Attribué', '已分配', 'Назначено'],
  noProfile: ['Manuell prüfen geht ohne Profil. Für Rückfragen aktiviere unter „Agenten“ ein Codex-Standardprofil.', 'Manual review needs no profile. Enable a standard Codex profile in Agents for text opinions.', 'La vérification manuelle ne nécessite aucun profil. Pour un avis écrit, activez un profil Codex standard dans Agents.', '手动审核无需配置。如需文字意见，请在智能体中启用标准 Codex 配置。', 'Для ручной проверки профиль не нужен. Для запроса мнения включите стандартный профиль Codex в разделе «Агенты».'],
  already: ['Schon zugeteilt', 'Already assigned', 'Déjà attribué', '已分配', 'Уже назначено'],
  undo: ['Rückgängig', 'Undo', 'Annuler', '撤销', 'Отменить'],
  undone: ['Vormerkung zurückgenommen.', 'Assignment undone.', 'Attribution annulée.', '已撤销安排。', 'Назначение отменено.'],
  details: ['Details', 'Details', 'Détails', '详情', 'Подробности'],
  close: ['Schließen', 'Close', 'Fermer', '关闭', 'Закрыть'],
  checks: ['Prüfungen', 'Reviews', 'Vérifications', '审核', 'Проверки'],
  empty: ['Noch kein Prüfer vorgemerkt.', 'No reviewers assigned yet.', 'Aucun vérificateur prévu.', '尚未安排审核员。', 'Проверяющие ещё не назначены.'],
  instruction: ['Prüfauftrag', 'Review instructions', 'Consigne de vérification', '审核任务', 'Задание на проверку'],
  designHint: ['Passen Farben, Formen und Größen zur übrigen Gestaltung?', 'Do colors, shapes and sizes match the design?', 'Les couleurs, formes et tailles sont-elles cohérentes ?', '颜色、形状和大小是否与设计一致？', 'Соответствуют ли цвета, формы и размеры общему дизайну?'],
  uxHint: ['Ist der nächste Schritt ohne Anleitung verständlich?', 'Is the next step clear without instructions?', 'La suite est-elle claire sans instructions ?', '没有说明时，下一步是否清晰？', 'Понятен ли следующий шаг без инструкций?'],
  qaHint: ['Erfüllt das Ergebnis alle Anforderungen der Karte?', 'Does the result meet all card requirements?', 'Le résultat répond-il aux exigences de la carte ?', '结果是否符合卡片的全部要求？', 'Выполнены ли все требования карточки?'],
  securityHint: ['Welche Eingaben und Rechte muss der Server prüfen?', 'Which inputs and permissions must the server validate?', 'Quelles entrées et permissions le serveur doit-il valider ?', '服务器必须验证哪些输入和权限？', 'Какие данные и права должен проверить сервер?'],
  customHint: ['Worauf soll die Rolle achten?', 'What should this role look for?', 'Que doit vérifier ce rôle ?', '此角色需要关注什么？', 'На что обратить внимание?'],
  required: ['Vor Abschluss erforderlich', 'Required before completion', 'Requis avant clôture', '完成前必须通过', 'Обязательно до завершения'],
  testFailed: ['Test fehlgeschlagen', 'Test failed', 'Test échoué', '测试失败', 'Тест не пройден'],
  optional: ['Optionale Zweitmeinung', 'Optional second opinion', 'Second avis facultatif', '可选的第二意见', 'Дополнительное мнение'],
  waiting: ['Die Prüfung wartet auf ein Ergebnis.', 'Waiting for a result to review.', 'En attente d’un résultat à vérifier.', '正在等待可供审核的结果。', 'Ожидание результата для проверки.'],
  changed: ['Seit der Freigabe hat sich der Stand geändert.', 'The result changed after approval.', 'Le contenu a changé depuis la validation.', '确认后内容已更改。', 'После одобрения данные изменились.'],
  approve: ['Manuell freigeben', 'Approve manually', 'Valider manuellement', '手动确认', 'Одобрить вручную'],
  confirm: ['Ich habe diesen Stand geprüft und gebe ihn frei.', 'I reviewed and approve this version.', 'J’ai vérifié cette version et je la valide.', '我已审核并批准此版本。', 'Я проверил и одобряю эту версию.'],
  profiles: ['Profile auf diesem Gerät', 'Profiles on this device', 'Profils sur cet appareil', '此设备上的配置', 'Профили на этом устройстве'],
  noRun: ['Vormerken startet jetzt noch keinen Agenten.', 'Assigning a reviewer does not start an agent right now.', 'L’attribution ne lance aucun agent pour l’instant.', '安排审核不会立即启动智能体。', 'Назначение пока не запускает агента.'],
  adminsPlan: ['Prüfer vormerken und freigeben dürfen nur Owner und Admins.', 'Only owners and admins may assign reviewers and approve.', 'Seuls les propriétaires et les admins peuvent prévoir des vérificateurs et valider.', '只有所有者和管理员可以安排审核员并确认。', 'Назначать проверяющих и одобрять могут только владельцы и администраторы.'],
  readOnly: ['Nur Leserechte für Prüfungen.', 'Read-only access to reviews.', 'Vérifications en lecture seule.', '审核仅供查看。', 'Проверки доступны только для чтения.'],
  consult: ['Prüfer fragen', 'Ask reviewer', 'Demander un avis écrit', '获取文字意见', 'Запросить мнение по тексту'],
  preview: ['Das gewählte Codex-Profil erhält nur Titel, Prüfart, Anweisungen und den eingegebenen Auszug. Es hat keinen Dateizugriff. Die Antwort ist eine private Empfehlung.', 'The selected Codex profile only receives the title, review type, instructions and any excerpt you enter. It has no file access. Its reply is private advice.', 'Le profil Codex choisi reçoit uniquement le titre, le type, les consignes et votre extrait, sans accès aux fichiers. Sa réponse est un avis privé.', '所选 Codex 配置仅接收标题、审核类型、说明及你输入的摘录，无法访问文件。答复为私人建议。', 'Выбранному профилю Codex передаются только заголовок, вид проверки, инструкции и ваш отрывок. Доступа к файлам нет. Ответ — личная рекомендация.'],
  evidence: ['Ergebnis- oder Testauszug (optional)', 'Result or test excerpt (optional)', 'Extrait de résultat ou de test (facultatif)', '结果或测试摘录（可选）', 'Отрывок результата или теста (необязательно)'],
  edit: ['Prüfauftrag ändern', 'Edit review', 'Modifier la vérification', '修改审核任务', 'Изменить задание'],
  reset: ['Ändern oder Entfernen hebt die Freigabe auf.', 'Editing or removing this review clears its approval.', 'Modifier ou retirer cette vérification annule sa validation.', '修改或移除此审核将取消批准。', 'Изменение или удаление проверки отменит одобрение.'],
  send: ['An Codex senden', 'Send to Codex', 'Envoyer à Codex', '发送给 Codex', 'Отправить в Codex'],
  stop: ['Anfrage stoppen', 'Stop request', 'Arrêter la demande', '停止请求', 'Остановить запрос'],
  late: ['Der Prüfer hat zu lange gebraucht. Frag noch einmal oder wähle eine niedrigere Denkstufe.', 'The reviewer took too long. Ask again or choose a lower reasoning level.', 'Le vérificateur a mis trop de temps. Redemandez ou choisissez un niveau de raisonnement plus bas.', '审核员用时过长。请重新询问，或选择较低的推理强度。', 'Проверяющий отвечал слишком долго. Спросите ещё раз или выберите меньшую глубину рассуждений.'],
  silent: ['Keine brauchbare Antwort vom Prüfer. Frag noch einmal oder prüfe die Anmeldung und das Modell seines Profils.', 'No usable answer from the reviewer. Ask again, or check the sign-in and the model of its profile.', 'Aucune réponse exploitable du vérificateur. Redemandez ou vérifiez la connexion et le modèle de son profil.', '审核员没有给出可用的回答。请重新询问，或检查其配置的登录状态和模型。', 'Нет пригодного ответа от проверяющего. Спросите ещё раз или проверьте вход и модель его профиля.'],
  opinion: ['Rückmeldung', 'Feedback', 'Avis écrit', '文字意见', 'Мнение по тексту'],
  blank: ['Ohne Prüfer', 'No reviewers', 'Sans vérificateur', '未安排审核员', 'Без проверяющих'],
  error: ['Prüfungen konnten nicht aktualisiert werden. Lade den Stand neu.', 'Reviews could not be updated. Reload the latest version.', 'Échec de la mise à jour. Rechargez les vérifications.', '无法更新审核。请重新加载。', 'Не удалось обновить проверки. Загрузите данные заново.'],
} as const;

export const reviewCopy = (language: LanguagePreference) =>
  (key: keyof typeof copy) => copy[key][({de:0, en:1, fr:2,'zh-CN':3, ru:4} as const)[language]];

/** Why a reviewer gave no opinion. Loading the board again helps only when the board has changed. */
export function noOpinion(language: LanguagePreference, reason: unknown): string {
  const own = failureText(reason), t = reviewCopy(language);
  if (own === codes.timeout) return t('late');
  if (own.startsWith('DEVICE_MANAGER_') && own !== codes.cancelled) return t('silent');
  const team = teamFailure(own, language);
  return coreFailure(language, own) ?? (team === own ? t('error') : team);
}
