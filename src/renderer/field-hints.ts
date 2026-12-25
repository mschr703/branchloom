import { currentLanguage, languageLocale, type LanguagePreference } from './language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const copy = {
  text: line('Fülle dieses Feld aus.', 'Fill in this field.', 'Remplissez ce champ.', '请填写此字段。', 'Заполните это поле.'),
  choice: line('Wähle etwas aus.', 'Choose an option.', 'Choisissez une option.', '请选择一项。', 'Выберите вариант.'),
  tick: line('Setze hier ein Häkchen.', 'Tick this box.', 'Cochez cette case.', '请勾选此项。', 'Поставьте здесь галочку.'),
  file: line('Wähle eine Datei aus.', 'Choose a file.', 'Choisissez un fichier.', '请选择文件。', 'Выберите файл.'),
  email: line('Gib eine gültige E-Mail-Adresse ein.', 'Enter a valid email address.', 'Saisissez une adresse e-mail valide.', '请输入有效的电子邮件地址。', 'Введите правильный адрес почты.'),
  url: line('Gib eine vollständige Adresse ein, zum Beispiel https://example.com.', 'Enter a full address, for example https://example.com.',
    'Saisissez une adresse complète, par exemple https://example.com.', '请输入完整网址，例如 https://example.com。', 'Введите адрес полностью, например https://example.com.'),
  number: line('Gib eine Zahl ein.', 'Enter a number.', 'Saisissez un nombre.', '请输入数字。', 'Введите число.'),
  whole: line('Gib eine ganze Zahl ein.', 'Enter a whole number.', 'Saisissez un nombre entier.', '请输入整数。', 'Введите целое число.'),
  date: line('Gib ein vollständiges Datum ein.', 'Enter a full date.', 'Saisissez une date complète.', '请输入完整日期。', 'Введите дату полностью.'),
  time: line('Gib eine vollständige Uhrzeit ein.', 'Enter a full time.', 'Saisissez une heure complète.', '请输入完整时间。', 'Введите время полностью.'),
  short: line('Gib mindestens {0} Zeichen ein.', 'Enter at least {0} characters.', 'Saisissez au moins {0} caractères.', '请至少输入 {0} 个字符。', 'Минимум символов: {0}.'),
  long: line('Gib höchstens {0} Zeichen ein.', 'Enter at most {0} characters.', 'Saisissez au plus {0} caractères.', '最多输入 {0} 个字符。', 'Максимум символов: {0}.'),
  low: line('Der kleinste Wert ist {0}.', 'The lowest value is {0}.', 'La valeur minimale est {0}.', '最小值为 {0}。', 'Наименьшее значение: {0}.'),
  high: line('Der größte Wert ist {0}.', 'The highest value is {0}.', 'La valeur maximale est {0}.', '最大值为 {0}。', 'Наибольшее значение: {0}.'),
  early: line('Das früheste Datum ist {0}.', 'The earliest date is {0}.', 'La première date possible est {0}.', '最早日期为 {0}。', 'Самая ранняя дата: {0}.'),
  late: line('Das späteste Datum ist {0}.', 'The latest date is {0}.', 'La dernière date possible est {0}.', '最晚日期为 {0}。', 'Самая поздняя дата: {0}.'),
  wrong: line('Diese Eingabe passt hier nicht.', 'This entry does not fit here.', 'Cette saisie ne convient pas ici.', '此输入不适用于此处。', 'Это значение здесь не подходит.'),
} satisfies Record<string, Record<LanguagePreference, string>>;

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const isField = (node: unknown): node is Field =>
  node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement;

/** What is wrong with a field, in the language of the app. */
export function fieldHint(field: Field, language: LanguagePreference): string {
  const { validity, type } = field;
  const say = (key: keyof typeof copy, value: string | number = '') => copy[key][language].replace('{0}', String(value));
  const input = field instanceof HTMLInputElement ? field : null;
  if (validity.badInput) return say(type === 'date' || type === 'time' ? type : 'number');
  if (validity.valueMissing)
    return say(type === 'checkbox' ? 'tick' : type === 'file' ? 'file' : type === 'radio' || field instanceof HTMLSelectElement ? 'choice' : 'text');
  if (validity.typeMismatch) return say(type === 'email' ? 'email' : 'url');
  if (validity.tooShort || validity.tooLong) {
    const { minLength, maxLength } = field as HTMLInputElement | HTMLTextAreaElement;
    return validity.tooShort ? say('short', minLength) : say('long', maxLength);
  }
  if (input && (validity.rangeUnderflow || validity.rangeOverflow)) {
    const limit = validity.rangeUnderflow ? input.min : input.max;
    if (type !== 'date') return say(validity.rangeUnderflow ? 'low' : 'high', limit);
    return say(validity.rangeUnderflow ? 'early' : 'late', new Date(limit + 'T12:00:00').toLocaleDateString(languageLocale(language), { dateStyle: 'medium' }));
  }
  if (input && validity.stepMismatch && type === 'number' && Number.isInteger(Number(input.step || 1))) return say('whole');
  return validity.patternMismatch && field.title || say('wrong');
}

/** The browser part writes its hints at fields in the language of the operating system. Fields with words of their own keep them. */
export function installFieldHints(root: Document = document): () => void {
  const ours = new Map<Field, string>();
  const refresh = (field: Field) => {
    if (field.validity.customError && ours.get(field) !== field.validationMessage) { ours.delete(field); return; }
    field.setCustomValidity('');
    ours.delete(field);
    if (field.validity.valid) return;
    const hint = fieldHint(field, currentLanguage());
    field.setCustomValidity(hint);
    ours.set(field, hint);
  };
  const single = (event: Event) => { if (isField(event.target)) refresh(event.target); };
  const typed = (event: Event) => { if (isField(event.target) && ours.has(event.target)) refresh(event.target); };
  // A field may also have been filled by the app. A hint left behind would keep the form from being sent.
  const before = () => { for (const field of [...ours.keys()]) if (field.isConnected) refresh(field); else ours.delete(field); };
  const listeners = [['invalid', single], ['input', typed], ['change', typed], ['click', before], ['keydown', before]] as const;
  for (const [name, listener] of listeners) root.addEventListener(name, listener, true);
  return () => { for (const [name, listener] of listeners) root.removeEventListener(name, listener, true); };
}
