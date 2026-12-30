import type { LanguagePreference } from './language';

type Words = { yes: string; go: string; no: string; asks?: RegExp; verbs: string; dangers: string };

/** The verbs our questions end or begin with. Anything else gets the neutral answer. */
const words: Record<LanguagePreference, Words> = {
  de: { yes: 'Ja', go: 'Fortfahren', no: 'Abbrechen', asks: /^(?:hast|ist|sind|soll|sollen|willst|möchtest)\s/i,
    verbs: 'übernehmen starten ausführen bereitstellen archivieren zusammenführen wechseln schließen anlegen anhängen integrieren beenden stoppen trennen anhalten',
    dangers: 'löschen verwerfen entfernen ersetzen verlassen leeren zurücksetzen' },
  en: { yes: 'Yes', go: 'Continue', no: 'Cancel', asks: /^(?:have|has|is|are|did|do|does|should)\s/i,
    verbs: 'apply start run provide archive merge switch close create append integrate end stop disconnect', dangers: 'delete discard remove replace leave clear reset' },
  fr: { yes: 'Oui', go: 'Continuer', no: 'Annuler', asks: /^(?:avez|est|sont|voulez)[\s-]/i,
    verbs: 'appliquer démarrer exécuter archiver fusionner changer fermer créer ajouter intégrer terminer arrêter déconnecter', dangers: 'supprimer abandonner retirer remplacer quitter effacer réinitialiser' },
  'zh-CN': { yes: '是', go: '继续', no: '取消', verbs: '应用 启动 运行 归档 合并 切换 关闭 创建 添加 集成 停止 断开', dangers: '删除 放弃 移除 替换 离开 清空 重置' },
  ru: { yes: 'Да', go: 'Продолжить', no: 'Отмена', asks: /^вы\s/i,
    verbs: 'применить запустить выполнить архивировать объединить переключить закрыть создать добавить остановить отключить', dangers: 'удалить отменить убрать заменить покинуть выйти очистить сбросить' },
};
const PAIRS: Record<string, string> = { '„': '“”', '“': '”', '«': '»', '"': '"', '「': '」' };

/** Sentences of a text. What stands in quotes is a name and never ends one. */
function sentences(text: string): string[] {
  const parts: string[] = [];
  let from = 0, close = '';
  for (let at = 0; at < text.length; at++) {
    const sign = text[at]!;
    if (close) { if (close.includes(sign)) close = ''; continue; }
    if (PAIRS[sign] && [...PAIRS[sign]].some(end => text.indexOf(end, at + 1) > at)) { close = PAIRS[sign]; continue; }
    const ends = sign === '\n' || '。？！'.includes(sign) || ('.!?'.includes(sign) && (at + 1 === text.length || /\s/.test(text[at + 1]!)));
    if (!ends) continue;
    parts.push(text.slice(from, at + 1)); from = at + 1;
  }
  parts.push(text.slice(from));
  // A line break after punctuation is a separate part. Keep it between paragraphs and list items.
  return parts;
}

/** Splits a question into its heading, the rest and an answer that says what happens. Every word of the text stays. */
export function questionText(message: string, language: LanguagePreference): { title: string; detail: string; yes: string; no: string; danger: boolean } {
  const { yes, go, no, asks, verbs, dangers } = words[language];
  const parts = sentences(message.trim());
  const at = parts.findIndex(part => /[?？]\s*$/.test(part));
  const title = (at < 0 ? '' : parts[at]!).trim();
  const detail = parts.filter((_, index) => index !== at).join('').trim();
  // Names in quotes say nothing about the answer.
  const bare = title.replace(/„[^“”]*[“”]|“[^”]*”|«[^»]*»|"[^"]*"|「[^」]*」/g, '').trim();
  const found = (list: string) => list.split(' ').find(verb => language === 'zh-CN' ? bare.includes(verb)
    : new RegExp(language === 'de' ? `(?:^|\\s)${verb}\\s*\\?$` : `^${verb}(?=[\\s?])`, 'iu').test(bare));
  const lost = found(dangers), verb = lost ?? found(verbs);
  return { title: title || detail, detail: title ? detail : '', no, danger: !!lost,
    yes: verb ? verb[0]!.toLocaleUpperCase(language) + verb.slice(1) : asks?.test(bare) ? yes : go };
}
