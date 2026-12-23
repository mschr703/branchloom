import { phraseBook } from '../phrase-book';

/** Why the shared team manager does not answer in the team chat, and who can change that. */
export const teamManagerReasonText = phraseBook({
  'Der Team-Manager {0} ist ausgeschaltet.': ['The team manager {0} is switched off.', 'Le gestionnaire d’équipe {0} est désactivé.', '团队管理器 {0} 已停用。', 'Менеджер команды {0} отключён.'],
  'Der Team-Owner kann ihn auf seinem Gerät einschalten oder einen anderen Agenten wählen.': ['The team owner can switch it on or choose another agent on their device.', 'Le propriétaire de l’équipe peut l’activer ou choisir un autre agent sur son appareil.', '团队所有者可以在自己的设备上启用它或选择其他智能体。', 'Владелец команды может включить его или выбрать другого агента на своём устройстве.'],
  'Schalte ihn auf dem Gerät mit dem Teamserver ein oder wähle dort einen anderen Agenten.': ['Switch it on or choose another agent on the device that runs the team server.', 'Activez-le ou choisissez un autre agent sur l’appareil qui héberge le serveur d’équipe.', '请在运行团队服务器的设备上启用它或选择其他智能体。', 'Включите его или выберите другого агента на устройстве с сервером команды.'],
  'Der Team-Owner kann einen anderen Agenten wählen.': ['The team owner can choose another agent.', 'Le propriétaire de l’équipe peut choisir un autre agent.', '团队所有者可以选择其他智能体。', 'Владелец команды может выбрать другого агента.'],
  'Wähle auf dem Gerät mit dem Teamserver einen anderen Agenten.': ['Choose another agent on the device that runs the team server.', 'Choisissez un autre agent sur l’appareil qui héberge le serveur d’équipe.', '请在运行团队服务器的设备上选择其他智能体。', 'Выберите другого агента на устройстве с сервером команды.'],
  'Noch kein Team-Manager gewählt.': ['No team manager chosen yet.', 'Aucun gestionnaire d’équipe choisi pour l’instant.', '尚未选择团队管理器。', 'Менеджер команды ещё не выбран.'],
  'Der Team-Owner legt ihn auf seinem Gerät fest.': ['The team owner sets it on their device.', 'Le propriétaire de l’équipe le définit sur son appareil.', '由团队所有者在自己的设备上设置。', 'Его назначает владелец команды на своём устройстве.'],
  'Der Team-Owner hat Fragen von Mitgliedern nicht freigegeben.': ['The team owner has not enabled questions from members.', 'Le propriétaire de l’équipe n’a pas autorisé les questions des membres.', '团队所有者尚未开放成员提问。', 'Владелец команды не разрешил вопросы от участников.'],
  'Den Team-Manager fragen nur Mitglieder mit Planungsrecht.': ['Only members with planning permission can ask the team manager.', 'Seuls les membres autorisés à planifier peuvent interroger le gestionnaire d’équipe.', '只有拥有规划权限的成员才能向团队管理器提问。', 'Спрашивать менеджера команды могут только участники с правом планирования.'],
});
