import { phraseBook } from '../phrase-book';

/** Asking the owner for the permission to start own agents. {0} is a name: the owner's where a member reads it, the member's where the owner does. */
export const agentRequestText = phraseBook({
  'Um hier eigene Agenten zu starten, brauchst du eine Freigabe.': ['You need permission to start your own agents here.', 'Une autorisation est nécessaire pour lancer vos agents ici.', '在此启动自己的智能体需要获得授权。', 'Чтобы запускать здесь своих агентов, нужно разрешение.'],
  'Freigabe anfragen': ['Ask for permission', 'Demander l’autorisation', '申请授权', 'Запросить разрешение'],
  'Freigabe angefragt. {0} entscheidet.': ['Permission requested. {0} decides.', 'Autorisation demandée. {0} décide.', '已申请授权，由 {0} 决定。', 'Разрешение запрошено. Решает {0}.'],
  'Anfrage zurückziehen': ['Withdraw request', 'Retirer la demande', '撤回申请', 'Отозвать запрос'],
  '{0} gibt eigene Agenten gerade nicht frei.': ['{0} is not allowing own agents right now.', '{0} n’autorise pas d’agents personnels pour le moment.', '{0} 暂时不允许使用自己的智能体。', '{0} пока не разрешает запускать своих агентов.'],
  'Noch einmal anfragen': ['Ask again', 'Redemander', '再次申请', 'Запросить ещё раз'],
  'Frag {0} im Teamchat danach.': ['Ask {0} in the team chat.', 'Demandez à {0} dans le chat d’équipe.', '请在团队聊天中询问 {0}。', 'Спросите в командном чате: {0}.'],
  'Der Owner': ['The owner', 'Le propriétaire', '所有者', 'Владелец'],
  'Anfragen': ['Requests', 'Demandes', '申请', 'Запросы'],
  '{0} möchte eigene Agenten starten': ['{0} would like to start their own agents', '{0} souhaite lancer ses propres agents', '{0} 想启动自己的智能体', '{0} хочет запускать своих агентов'],
  'Sie laufen auf dem Computer und mit dem Konto von {0}.': ['They run on the computer and with the account of {0}.', 'Ils s’exécutent sur l’ordinateur et avec le compte de {0}.', '它们在 {0} 的电脑上使用其账户运行。', 'Они работают на компьютере и с аккаунтом участника {0}.'],
  'Freigeben': ['Allow', 'Autoriser', '授权', 'Разрешить'],
  'Nicht jetzt': ['Not now', 'Pas maintenant', '暂不', 'Не сейчас'],
  '{0} kann jetzt eigene Agenten starten.': ['{0} can start their own agents now.', '{0} peut maintenant lancer ses propres agents.', '{0} 现在可以启动自己的智能体。', '{0} теперь может запускать своих агентов.'],
});
export const useAgentRequestText = agentRequestText.useText;
