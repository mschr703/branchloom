import { fold, isCommonWord, splitWords, type AtlasNode } from './knowledge-atlas';

/** Words of a question that never say what it is about. Written without accents, like everything the search compares. */
const filler = new Set((`das ihn ihm bis mal gar nun seit ich ihr wir sie mir mich dir dich uns euch ist bin bist war wer wen wem warum wieso weshalb wann wohin woher welche welcher welches welchen eigentlich gerade
funktioniert funktionieren lauft laufen passiert heisst bedeutet macht gemacht findet finde zeig zeige gibt bekomme bekommt bekommen kriegt
who why whom which does did has had was were work works working happen happens mean means show find get gets
qui que quoi quand pourquoi comment quel quelle quels quelles est sont marche fonctionne montre trouve
кто где куда зачем почему какои какая какие какое работает покажи наиди`).split(/\s+/));

/** Cuts the ending off a typed word. The rest is looked for inside the texts, so it only has to be the part that all forms share. */
function stem(word: string) {
  if (word.length < 5) return word;
  if (/\p{Script=Cyrillic}/u.test(word)) {
    const short = word.replace(/(?:ениями|ениях|ением|ения|ение|ении|аете|уете|ает|ают|ует|уют|ить|ать|ять|еть|ыми|ими|ого|его|ому|ему|ами|ями|ах|ях|ов|ев|ам|ям|ом|ем|ой|ои|ый|ыи|ий|ии|ая|яя|ое|ее|ые|ие|ла|ло|ли|а|я|ы|и|у|ю|е|о|ь)$/u, '');
    return short.length > 3 ? short : word;
  }
  const bare = word.replace(/^ge(?=\p{L}{4,}(?:t|en)$)/u, '');
  // A long ending may take too much of a short word: “boote” is “boot”, not “boo”.
  return [/(?:ierungen|ierung|ungen|ung|ieren|iert|ments|ment|ings|ing|ations|ation|tions|tion|test|tet|ten|te|est|st|en|em|er|es|ed|ez|e|n|s|t)$/u, /(?:en|em|er|es|e|n|s|t)$/u, /[enst]$/u]
    .map(ending => bare.replace(ending, '')).find(short => short.length > 3) ?? word;
}

/**
 * Words that mean nearly the same, in all languages of the app. Someone who asks for money also wants the card about coins.
 * `<` is the start of a word. The list is short on purpose. It holds what comes up in most projects, not the subject of one.
 */
const families = [
  'geld|munz|<coin|wahrung|bezahl|zahlung|<preis|<kosten|<teuer|<money|<currenc|<payment|<price|<cost|<expens|<argent|<monnaie|<paiement|<prix|деньг|денег|монет|валют|оплат|<цена|<цены|стоимост|钱|金币|硬币|货币|价格|费用|成本|付款',
  '<handy|telefon|smartphone|<mobil|<phone|iphone|<android|мобильн|手机|移动端',
  '<shop|kaufen|<kauf|einkauf|verkauf|<store(?!d)|<purchas|<buy|boutique|<magasin|<achat|<achet|магазин|покуп|商店|购买',
  'fehler|<bug|<error|absturz|absturzt|<crash|kaputt|erreur|<bogue|ошибк|<сбо|错误|崩溃|故障',
  '<login|<anmeld|einlogg|<sign.?in|passwort|<password|<konto|<account|<connexion|mot de passe|<парол|аккаунт|登录|密码|账号',
  '<test|<pruf|uberpruf|<verif|<essai|<тест|<провер|测试|检查|验证',
  'schnell|langsam|geschwindig|ruckel|<speed|<slow|<faster|performan|<rapid|<lente|vitesse|быстр|медлен|скорост|速度|性能|卡顿',
  '<bild(?:er|ern|es)?(?!\\p{L})|<foto|<grafik|<image|<picture|<photo|screenshot|<icon|картин|изображен|<фото|图片|图像|截图|图标',
  'gerausch|klang|<musik|lautstark|<sound|<audio|<music|<volume|<musique|<звук|<музык|声音|音乐|音效',
  '<farb|<colou?r|<couleur|<цвет|颜色',
  'sprache|ubersetz|<translat|<language|<langue|traduct|<язык|перевод|语言|翻译',
  '<losch|geloscht|<entfern|<delet|<remov|<supprim|<efface|<удал|删除|移除',
  '<speicher|sicherung|<backup|<save|sauvegard|<enregistr|сохран|резервн|保存|备份',
  'sicherheit|datenschutz|<securit|<privacy|confidentialit|безопасн|安全|隐私',
  'einstellung|<option|<setting|<preferenc|konfigur|<config|<reglage|<parametr|настро|设置|配置',
  'nachricht|mitteilung|<message|<notif|<сообщен|уведомлен|消息|通知',
  '<termin(?!al)|<frist|<datum|kalender|deadline|<calendar|<schedul|<calendrier|echeance|<срок|календар|日历|截止|日程',
  '<nutzer|benutzer|anwender|<user|utilisateur|пользовател|用户',
  'mitglied|<team|<kolleg|<member|<colleague|<equipe|<membre|<collegue|участник|<команд|成员|团队',
  '<kunde|<kundin|<gast(?!ro)|<gaste|<customer|<guest|клиент|客户|顾客',
  '<hilfe|anleitung|<tutorial|<help|<guide|onboarding|<aide|didacticiel|<помощ|<справк|<обучен|帮助|教程|引导',
  '<suche|<suchen|<suchfeld|<search|<recherch|<cherch|<поиск|搜索|查找',
  '<datei|<file|<dokument|<document|<fichier|<фаил|<документ|文件|文档',
  '<ordner|verzeichnis|<folder|<director|<dossier|<папк|<каталог|文件夹|目录',
  'datenbank|<database|base de donnees|<sql|баз. данных|数据库',
  '<aktualisier|<update|<upgrade|mise a jour|<обновлен|<обновит|更新|升级',
  '<rechte(?!ck)|berechtig|<erlaub|<zugriff|freigab|<permission|<access|<autoris|<droits|разрешен|<доступ|权限|许可',
  '<internet|netzwerk|<network|<offline|<online|<reseau|интернет|<сеть|<сети|网络|离线|联网',
  '<knopf|<knopfe|schaltflach|<button|<bouton|<кнопк|按钮',
  'steuerung|<steuer[nt]|joystick|gamepad|<control|<tastatur|<keyboard|<clavier|управлен|клавиатур|控制|操作|键盘',
  '<animation|<animier|ubergang|<animat|<transition|анимац|动画',
  '<spieler|<player|<joueur|<игрок|玩家',
  '<vogel|<mowen?(?!\\p{L})|<enten?(?!\\p{L})|<birds?(?!\\p{L})|<seagull|<ducks?(?!\\p{L})|<oiseau|<mouette|<птиц|<чаик|鸟|海鸥',
  'dunkel|<nacht|<dark|<night|<sombre|<темн|深色|夜间',
  '<ki(?!\\p{L})|<ai(?!\\p{L})|<llm|<sprachmodell|kunstliche intelligenz|artificial intelligence|<ia(?!\\p{L})|<ии(?!\\p{L})|人工智能',
].map(family => new RegExp(family.replaceAll('<', '(?<!\\p{L})'), 'u'));

interface Entry<T = AtlasNode> { node: T; title: string; all: string }
interface Term { stem: string; family?: RegExp }
/** Folding every text is the slow part, and typing asks for the same texts again and again. */
const folded = new WeakMap<readonly AtlasNode[], Entry[]>();
const body = (node: AtlasNode) => [node.area ?? '', ...node.labels, node.text].join('\n');
// The title of a run is the one of its card. Counting it would list each card many times.
const heading = (node: AtlasNode) => node.kind === 'run' ? node.agent?.name ?? '' : node.title;

function entriesOf(nodes: readonly AtlasNode[]) {
  let entries = folded.get(nodes);
  if (!entries) folded.set(nodes, entries = nodes.map(node => { const title = fold(heading(node)); return { node, title, all: `${title}\n${fold(body(node))}` }; }));
  return entries;
}

function termsOf(query: string): Term[] {
  const words = splitWords(query).filter(word => word.length > 2 || /^(?:ki|ai|ia|ии)$/iu.test(word) || /\p{Script=Han}{2}/u.test(word));
  const subject = words.filter(word => !isCommonWord(word) && !filler.has(fold(word)));
  const terms = new Map<string, Term>();
  // A question of nothing but everyday words has no subject. One such word alone was meant.
  for (const word of (subject.length ? subject : words.length === 1 ? words : []).map(fold)) terms.set(stem(word), { stem: stem(word), family: families.find(family => family.test(word)) });
  return [...terms.values()];
}

const typedWords = (query: string) => fold(query).split(/\s+/).filter(Boolean);

/**
 * First come the sources that contain everything as it was typed, then those that say the same with other forms or related words.
 * If no source has all of it, one word is enough. A word that few sources use decides more than one that is everywhere.
 */
export function searchAtlas(nodes: readonly AtlasNode[], query: string): AtlasNode[] {
  return rankSources(entriesOf(nodes), query);
}

/** Use the same wording and relevance rules for the graph and its supporting sources. */
export function rankSources<T extends { id: string; date: string }>(entries: Entry<T>[], query: string): T[] {
  const typed = typedWords(query);
  if (!typed.length) return [];
  const newest = (a: { score: number; node: T }, b: { score: number; node: T }) => b.score - a.score || b.node.date.localeCompare(a.node.date);
  const exact = entries.flatMap(({ node, title, all }) => typed.every(word => all.includes(word)) ? [{ node, score: typed.filter(word => title.includes(word)).length }] : []).sort(newest);

  const terms = termsOf(query).map(({ stem: part, family }) => {
    const rare = (used: number) => Math.log(1 + entries.length / Math.max(1, used)) ** 2;
    const related = family ? entries.map(({ all }) => family.test(all)) : [];
    const used = entries.filter(({ all }) => all.includes(part)).length;
    // If nobody wrote the word itself, a related one stands for it.
    return { part, family, related, own: rare(used), kin: rare(related.filter(Boolean).length) * (used ? 0.5 : 0.9) };
  });
  const loose = entries.map(({ node, title, all }, index) => {
    let score = 0, found = 0;
    for (const { part, family, related, own, kin } of terms) {
      const value = Math.max(all.includes(part) ? own * (title.includes(part) ? 2 : 1) : 0, related[index] ? kin * (family!.test(title) ? 2 : 1) : 0);
      if (value) { score += value; found++; }
    }
    return { node, score, found };
  }).filter(({ found }) => found).sort(newest);
  const complete = loose.filter(({ found }) => found === terms.length);
  const seen = new Set(exact.map(({ node }) => node.id));
  return [...exact, ...(exact.length || complete.length ? complete : loose).filter(({ node }) => !seen.has(node.id))].map(({ node }) => node);
}

/** The place in the text that made a source a result. Empty when the title already shows it. */
export function searchPlace(node: AtlasNode, query: string): string {
  const typed = typedWords(query), terms = termsOf(query), title = fold(heading(node));
  const fits = (text: string) => typed.some(word => word.length > 2 && text.includes(word)) || terms.some(term => text.includes(term.stem) || term.family?.test(text));
  if (fits(title)) return '';
  for (const line of body(node).split('\n')) {
    if (!fits(fold(line))) continue;
    const clean = line.replace(/\s+/g, ' ').trim();
    let at = 0;
    for (const word of splitWords(clean)) {
      const start = clean.indexOf(word, at);
      if (fits(fold(word))) {
        // A few words before the place are enough to understand it.
        const from = start < 28 || clean.length <= 80 ? 0 : clean.indexOf(' ', start - 24) + 1;
        return (from ? '… ' : '') + clean.slice(from, from + 120);
      }
      at = start + word.length;
    }
    return clean.slice(0, 120);
  }
  return '';
}
