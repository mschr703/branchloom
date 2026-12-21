import type { TeamSpecialistRole } from './team-manager-specialists';

type Signals = Partial<Record<TeamSpecialistRole, 'title' | 'label'>>;

// Only the title and labels are available for routing. Never classify raw descriptions or private drafts.
const visual = /(?:^|[^\p{L}\p{N}])(?:ui|ux|design\p{L}*|layout\p{L}*|dialog|navigation|barrierefrei\p{L}*|kontrast\p{L}*|oberfläche|lesbar\p{L}*|tastatur\p{L}*|responsive|accessibility|a11y|screenreader|optik|optisch\p{L}*|visuell\p{L}*|farb\p{L}*|hintergrundfarbe|abstand|abstände|schrift\p{L}*|typografie|ausrichtung|darstellung|visual\p{L}*|colou?rs?|spacing|contrast|typography|font|keyboard|interface utilisateur|accessibilité|clavier|lisibilité|интерфейс|дизайн|клавиатура|читаемость)(?![\p{L}\p{N}])|界面|设计|无障碍|键盘|可读性/iu;
const protection = /(?:^|[^\p{L}\p{N}])(?:sicherheit\p{L}*|security|datenschutz\p{L}*|privacy|zugriff\p{L}*|berechtigung\p{L}*|personenbezogen\p{L}*|rechte|auth|oauth|mfa|totp|authentifi\p{L}*|autorisierung|verschlüsselung|authentication|authorization|permissions?|credentials?|sécurité|confidentialité|безопасность|доступ)(?![\p{L}\p{N}])|隐私|安全|权限/iu;
const login = /(?:^|[^\p{L}\p{N}])(?:anmeldung|login|sign in)(?![\p{L}\p{N}])|登录/iu;
const accessChange = /(?:^|[^\p{L}\p{N}])(?:zugriff\p{L}*|berechtigung(?:en)?|personenbezogen\p{L}*|persönlicher daten|permissions?|access control|access boundaries|personal data|credentials?|verschlüsselung|autorisierung|authorization|authentication|authentifi\p{L}*|sicherheitsprüf\p{L}*|security review|données personnelles|limites d’accès|личных данных|границы доступа)(?![\p{L}\p{N}])|权限|个人数据|访问边界/iu;
const appearanceOnly = /(?:nur|rein|lediglich|ausschließlich)\s+(?:die\s+|das\s+|den\s+)?(?:optik|optisch|visuell|layout|farbe|design|abstände|schrift|darstellung)|(?:visual|cosmetic|style|layout) only/iu;
const duplicatePayment = /(?:doppel|mehrfach|zweimal|gleichzeitig|parallel|double|duplicate|concurrent).{0,32}(?:zahlung|\b(?:be)?zahl(?:t|en)\b|abbuch|payment|charge)|(?:zahlung|\b(?:be)?zahl(?:t|en)\b|abbuch|payment|charge).{0,32}(?:doppelt|mehrfach|zweimal|gleichzeitig|parallel|twice|concurrent)|doubles débits|重复扣款|двойного списания/iu;

export function mentionsDuplicatePayment(text: string) {
  return duplicatePayment.test(text.normalize('NFKC'));
}

/** A visual change to a login screen is not itself a change to access controls. */
export function specialistSignals(title: string, labels: readonly string[] = []): Signals {
  const subject = title.normalize('NFKC').trim();
  const tags = labels.map(value => value.normalize('NFKC').trim());
  const source = (pattern: RegExp) => pattern.test(subject) ? 'title' : tags.some(tag => pattern.test(tag)) ? 'label' : undefined;
  const design = source(visual);
  const disclosure = design && appearanceOnly.test(subject) || /(?:keine?|ohne|no|without) (?:sicherheit|zugriffsänderung|security|privacy)/iu.test(subject)
    ? undefined : source(duplicatePayment) ?? source(accessChange) ?? (!design ? source(protection) ?? source(login) : undefined);
  return { ...(design && { design }), ...(disclosure && { disclosure }) };
}
