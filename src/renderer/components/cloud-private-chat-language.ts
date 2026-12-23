import type { DescriptionAccess } from '../../shared/cloud-private-chat';
import { phraseBook } from '../phrase-book';

export const privateChatText = phraseBook({
  'Von bis zu zehn passenden Karten ist auch die Beschreibung dabei.': ['For up to ten matching cards the description is included too.', 'Pour dix cartes pertinentes au maximum, la description est également transmise.', '其中最多 10 张相关卡片还会附带描述。', 'Не более чем для десяти подходящих карточек передаётся и описание.'],
  'Beschreibungen sind nicht dabei. In diesem Projekt lesen sie nur Mitglieder, die Agenten starten dürfen.': ['Descriptions are not included. In this project only members who may start agents can read them.', 'Les descriptions ne sont pas transmises. Dans ce projet, seuls les membres autorisés à lancer des agents peuvent les lire.', '不包括描述。在此项目中，只有可以启动智能体的成员才能阅读描述。', 'Описания не передаются. В этом проекте их читают только участники, которые могут запускать агентов.'],
  'Beschreibungen sind nicht dabei. Dieser Teamserver stellt sie dafür noch nicht bereit.': ['Descriptions are not included. This team server does not support that yet.', 'Les descriptions ne sont pas transmises. Ce serveur d’équipe ne le permet pas encore.', '不包括描述。此团队服务器尚不提供描述。', 'Описания не передаются. Этот сервер команды пока их не предоставляет.'],
  '{0} {0|Beschreibung|Beschreibungen} gelesen': ['Read {0} {0|description|descriptions}', '{0} {0|description lue|descriptions lues}', '已读取 {0} 张卡片的描述', 'Прочитано описаний: {0}'],
});

/** What the disclosure above the input says about descriptions. */
export const descriptionNote = {
  included: 'Von bis zu zehn passenden Karten ist auch die Beschreibung dabei.',
  right: 'Beschreibungen sind nicht dabei. In diesem Projekt lesen sie nur Mitglieder, die Agenten starten dürfen.',
  service: 'Beschreibungen sind nicht dabei. Dieser Teamserver stellt sie dafür noch nicht bereit.',
} as const satisfies Record<DescriptionAccess, keyof typeof privateChatText.book>;
