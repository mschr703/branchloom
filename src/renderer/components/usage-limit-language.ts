import { languageLocale, type LanguagePreference } from '../language';
import type { LimitAsk } from '../../shared/usage-limit';

interface UsageLimitCopy {
  title: string; hint: string; choice: string; saveFailed: string;
  reached: string; needsYou: string; slot: string; saved: string;
  /** With the time from `limitTime`. */
  continues: (when: string) => string; free: (when: string) => string; plan: (when: string) => string;
  asks: Record<LimitAsk, string>;
  now: string; end: string; endHint: string; failed: string;
  notice: string; understood: string; turnOff: string;
}

const copy: Record<LanguagePreference, UsageLimitCopy> = {
  de: {
    title: 'Nach dem Nutzungslimit weiterarbeiten',
    hint: 'Erreicht Codex sein Nutzungslimit, macht Branchloom im selben Gespräch weiter, sobald das Limit wieder frei ist. Der Auftrag wird nicht neu gesendet. Das geht höchstens dreimal hintereinander, beim Wochenlimit fragt Branchloom vorher. Computer und Branchloom müssen dafür an sein.',
    choice: 'Automatisch fortsetzen', saveFailed: 'Die Auswahl wurde nicht gespeichert.',
    reached: 'Nutzungslimit erreicht', needsYou: 'Nutzungslimit erreicht, wartet auf dich', slot: 'Wartet auf einen freien Platz',
    saved: 'Codex hat sein Nutzungslimit erreicht. Das Gespräch ist gespeichert. Computer und Branchloom müssen zu dieser Zeit an sein.',
    continues: when => `Geht ${when} weiter`, free: when => `Das Limit ist ${when} wieder frei.`, plan: when => `${when[0]!.toUpperCase()}${when.slice(1)} fortsetzen`,
    asks: {
      weekly: 'Das Wochenlimit ist erreicht. Branchloom macht erst weiter, wenn du zustimmst.',
      rounds: 'Branchloom hat dieses Gespräch schon dreimal hintereinander fortgesetzt. Weiter geht es erst, wenn du zustimmst.',
      time: 'Codex hat keine Uhrzeit genannt. Setze das Gespräch fort, sobald dein Limit wieder frei ist.',
      account: 'Das Guthaben ist aufgebraucht oder das Limit deines Arbeitsbereichs ist erreicht. Dafür gibt es keine Uhrzeit.',
      changed: 'Die Karte wurde inzwischen verschoben oder geändert. Prüfe, ob das Gespräch noch dazu passt.',
      blocked: 'Das automatische Fortsetzen hat nicht geklappt.',
      off: 'Das automatische Fortsetzen ist ausgeschaltet.',
    },
    now: 'Jetzt fortsetzen', end: 'Nicht fortsetzen', endHint: 'Der Lauf bleibt beendet. Auf der Karte kannst du das Gespräch später selbst fortsetzen.', failed: 'Das hat nicht geklappt.',
    notice: 'Erreicht Codex sein Nutzungslimit, macht Branchloom danach im selben Gespräch von selbst weiter. Computer und Branchloom müssen dafür an sein.',
    understood: 'Verstanden', turnOff: 'Ausschalten',
  },
  en: {
    title: 'Continue after the usage limit',
    hint: 'When Codex reaches its usage limit, Branchloom continues in the same conversation as soon as the limit resets. The task is not sent again. This happens at most three times in a row, and Branchloom asks first at the weekly limit. The computer and Branchloom have to be on for this.',
    choice: 'Continue automatically', saveFailed: 'The choice was not saved.',
    reached: 'Usage limit reached', needsYou: 'Usage limit reached, waiting for you', slot: 'Waiting for a free slot',
    saved: 'Codex reached its usage limit. The conversation is saved. The computer and Branchloom have to be on at that time.',
    continues: when => `Continues ${when}`, free: when => `The limit resets ${when}.`, plan: when => `Continue ${when}`,
    asks: {
      weekly: 'The weekly limit is reached. Branchloom continues only if you agree.',
      rounds: 'Branchloom has already continued this conversation three times in a row. It goes on only if you agree.',
      time: 'Codex did not state a time. Continue the conversation once your limit has reset.',
      account: 'The balance is used up or the limit of your workspace is reached. There is no time for that.',
      changed: 'The card was moved or changed meanwhile. Check whether the conversation still fits.',
      blocked: 'Continuing automatically did not work.',
      off: 'Continuing automatically is switched off.',
    },
    now: 'Continue now', end: 'Do not continue', endHint: 'The run stays ended. You can continue the conversation yourself later on the card.', failed: 'That did not work.',
    notice: 'When Codex reaches its usage limit, Branchloom continues by itself in the same conversation afterwards. The computer and Branchloom have to be on for this.',
    understood: 'Got it', turnOff: 'Switch off',
  },
  fr: {
    title: 'Continuer après la limite d’utilisation',
    hint: 'Quand Codex atteint sa limite d’utilisation, Branchloom continue dans la même conversation dès que la limite est levée. La tâche n’est pas renvoyée. Cela se produit au plus trois fois de suite, et Branchloom demande d’abord pour la limite hebdomadaire. L’ordinateur et Branchloom doivent être allumés.',
    choice: 'Continuer automatiquement', saveFailed: 'Le choix n’a pas été enregistré.',
    reached: 'Limite d’utilisation atteinte', needsYou: 'Limite d’utilisation atteinte, en attente de votre décision', slot: 'En attente d’une place libre',
    saved: 'Codex a atteint sa limite d’utilisation. La conversation est enregistrée. L’ordinateur et Branchloom doivent être allumés à ce moment-là.',
    continues: when => `Reprend ${when}`, free: when => `La limite est levée ${when}.`, plan: when => `Continuer ${when}`,
    asks: {
      weekly: 'La limite hebdomadaire est atteinte. Branchloom ne continue que si vous êtes d’accord.',
      rounds: 'Branchloom a déjà repris cette conversation trois fois de suite. Elle ne continue que si vous êtes d’accord.',
      time: 'Codex n’a pas indiqué d’heure. Continuez la conversation dès que votre limite est levée.',
      account: 'Le solde est épuisé ou la limite de votre espace de travail est atteinte. Il n’y a pas d’heure pour cela.',
      changed: 'La carte a été déplacée ou modifiée entre-temps. Vérifiez que la conversation convient toujours.',
      blocked: 'La reprise automatique n’a pas fonctionné.',
      off: 'La reprise automatique est désactivée.',
    },
    now: 'Continuer maintenant', end: 'Ne pas continuer', endHint: 'L’exécution reste terminée. Vous pourrez continuer la conversation vous-même plus tard sur la carte.', failed: 'Cela n’a pas fonctionné.',
    notice: 'Quand Codex atteint sa limite d’utilisation, Branchloom continue ensuite de lui-même dans la même conversation. L’ordinateur et Branchloom doivent être allumés.',
    understood: 'Compris', turnOff: 'Désactiver',
  },
  'zh-CN': {
    title: '达到使用上限后继续工作',
    hint: '当 Codex 达到使用上限时，Branchloom 会在上限重置后于同一对话中继续，不会重新发送任务。最多连续三次，遇到每周上限时会先询问你。电脑和 Branchloom 需要保持开启。',
    choice: '自动继续', saveFailed: '选择未保存。',
    reached: '已达到使用上限', needsYou: '已达到使用上限，等待你决定', slot: '正在等待空闲位置',
    saved: 'Codex 已达到使用上限，对话已保存。届时电脑和 Branchloom 需要保持开启。',
    continues: when => `将于 ${when} 继续`, free: when => `上限将于 ${when} 重置。`, plan: when => `${when} 继续`,
    asks: {
      weekly: '已达到每周上限。只有你同意后 Branchloom 才会继续。', rounds: 'Branchloom 已连续三次继续此对话。只有你同意后才会再继续。',
      time: 'Codex 没有给出时间。请在上限重置后继续对话。', account: '余额已用完，或你的工作区已达到上限。这种情况没有重置时间。',
      changed: '卡片在此期间被移动或修改过。请检查对话是否仍然适用。', blocked: '自动继续未成功。', off: '自动继续已关闭。',
    },
    now: '立即继续', end: '不再继续', endHint: '运行保持结束状态。之后你可以在卡片上自行继续对话。', failed: '操作未成功。',
    notice: '当 Codex 达到使用上限时，Branchloom 之后会在同一对话中自动继续。电脑和 Branchloom 需要保持开启。',
    understood: '知道了', turnOff: '关闭',
  },
  ru: {
    title: 'Продолжать после лимита использования',
    hint: 'Когда Codex достигает лимита использования, Branchloom продолжает в том же разговоре, как только лимит сбросится. Задача не отправляется заново. Не более трёх раз подряд, а при недельном лимите Branchloom сначала спросит. Компьютер и Branchloom должны быть включены.',
    choice: 'Продолжать автоматически', saveFailed: 'Выбор не сохранён.',
    reached: 'Лимит использования достигнут', needsYou: 'Лимит использования достигнут, ждёт вас', slot: 'Ждёт свободного места',
    saved: 'Codex достиг лимита использования. Разговор сохранён. В это время компьютер и Branchloom должны быть включены.',
    continues: when => `Продолжится ${when}`, free: when => `Лимит сбросится ${when}.`, plan: when => `Продолжить ${when}`,
    asks: {
      weekly: 'Достигнут недельный лимит. Branchloom продолжит только с вашего согласия.',
      rounds: 'Branchloom уже трижды подряд продолжал этот разговор. Дальше только с вашего согласия.',
      time: 'Codex не назвал время. Продолжите разговор, когда лимит сбросится.',
      account: 'Баланс исчерпан или достигнут лимит вашего рабочего пространства. Времени сброса для этого нет.',
      changed: 'Карточку тем временем переместили или изменили. Проверьте, подходит ли ещё разговор.',
      blocked: 'Автоматически продолжить не удалось.',
      off: 'Автоматическое продолжение выключено.',
    },
    now: 'Продолжить сейчас', end: 'Не продолжать', endHint: 'Запуск останется завершённым. Позже вы сможете сами продолжить разговор на карточке.', failed: 'Не получилось.',
    notice: 'Когда Codex достигает лимита использования, Branchloom затем сам продолжает в том же разговоре. Компьютер и Branchloom должны быть включены.',
    understood: 'Понятно', turnOff: 'Выключить',
  },
};

export const usageLimitCopy = (language: LanguagePreference): UsageLimitCopy => copy[language];

/** The clock of this computer, with the day only when it is another one. */
export function limitTime(language: LanguagePreference, value: string): string {
  const date = new Date(value), locale = languageLocale(language);
  const time = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const day = date.toDateString() === new Date().toDateString() ? null : date.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' });
  switch (language) {
    case 'de': return `${day ? `am ${day} ` : ''}um ${time} Uhr`;
    case 'en': return `${day ? `on ${day} ` : ''}at ${time}`;
    case 'fr': return `${day ? `le ${day} ` : ''}à ${time}`;
    case 'zh-CN': return `${day ? `${day} ` : ''}${time}`;
    case 'ru': return `${day ? `${day} ` : ''}в ${time}`;
  }
}
