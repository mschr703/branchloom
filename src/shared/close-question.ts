type Words = { title: string; one: string; more: string; yes: string; no: string };

/** The main process needs these too, for the case that the page cannot ask. */
const words: Record<string, Words> = {
  de: { title: 'Branchloom schließen?', yes: 'Beenden und schließen', no: 'Abbrechen',
    one: 'Ein Agent läuft noch und wird dabei beendet. Was er schon geändert hat, bleibt erhalten.',
    more: '{0} Agenten laufen noch und werden dabei beendet. Was sie schon geändert haben, bleibt erhalten.' },
  en: { title: 'Close Branchloom?', yes: 'End and close', no: 'Cancel',
    one: 'An agent is still running and will be ended. What it has already changed is kept.',
    more: '{0} agents are still running and will be ended. What they have already changed is kept.' },
  fr: { title: 'Fermer Branchloom ?', yes: 'Arrêter et fermer', no: 'Annuler',
    one: 'Un agent est encore en cours et sera arrêté. Ce qu’il a déjà modifié est conservé.',
    more: '{0} agents sont encore en cours et seront arrêtés. Ce qu’ils ont déjà modifié est conservé.' },
  'zh-CN': { title: '关闭 Branchloom？', yes: '结束并关闭', no: '取消',
    one: '还有 1 个智能体在运行，关闭时会被结束。已经做出的更改会保留。',
    more: '还有 {0} 个智能体在运行，关闭时会被结束。已经做出的更改会保留。' },
  ru: { title: 'Закрыть Branchloom?', yes: 'Остановить и закрыть', no: 'Отмена',
    one: 'Один агент ещё работает и будет остановлен. То, что он уже изменил, сохранится.',
    more: 'Ещё работают агенты: {0}. Они будут остановлены. То, что они уже изменили, сохранится.' },
};

export function closeQuestion(agents: number, language: string): { title: string; detail: string; yes: string; no: string } {
  const { title, one, more, yes, no } = words[language] ?? words[Object.keys(words).find(name => name.slice(0, 2) === language.slice(0, 2)) ?? 'en']!;
  return { title, detail: agents === 1 ? one : more.replace('{0}', String(agents)), yes, no };
}
