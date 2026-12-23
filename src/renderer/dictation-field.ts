import type { DictationLanguage } from '../shared/dictation-language';

export type WritingField = HTMLInputElement | HTMLTextAreaElement;

/** Words of all five interface languages, plus the names forms use. */
const secrets = /passw|kennwort|passphrase|mot de passe|парол|密码|口令|token|токен|令牌|secret|geheim|секрет|密钥|schlüssel|credential|one-time|\b(?:pin|key|clé)\b|(?<!\p{L})ключ/iu;
const codes = /code(?!\p{L})|(?<!\p{L})код(?!\p{L}{3})|码/iu;

const labels = (field: WritingField) => [...field.labels ?? []].map(label => {
  const copy = label.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('input, textarea, select, button').forEach(control => control.remove());
  return copy.textContent ?? '';
});
const named = (field: WritingField) => (field.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
  .map(id => field.ownerDocument.getElementById(id)?.textContent ?? '');

/** Rather one harmless field too many than a password that a microphone picks up. */
function isSecret(field: WritingField): boolean {
  if (field.closest('[data-no-dictation]') || field.type === 'password' || field.form?.querySelector('input[type="password"]')) return true;
  const words = [field.name, field.id, field.autocomplete, field.placeholder, field.getAttribute('aria-label') ?? '', ...named(field), ...labels(field)].join('\n');
  return secrets.test(words) || field instanceof HTMLInputElement && codes.test(words);
}

/** The field the person is writing in, 'secret' where no recording may start, null when there is nothing to write in. */
export function dictationField(element: Element | null): WritingField | 'secret' | null {
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) || element.closest('.xterm')) return null;
  if (element instanceof HTMLInputElement && !['text', 'search', 'password'].includes(element.type)) return null;
  if (isSecret(element)) return 'secret';
  return element.disabled || element.readOnly ? null : element;
}

export function fieldLabel(field: WritingField): string {
  const name = [named(field).join(' '), field.getAttribute('aria-label') ?? '', labels(field).join(' '), field.placeholder]
    .map(text => text.replace(/\s+/g, ' ').trim()).find(Boolean) ?? '';
  return name.length > 40 ? name.slice(0, 39).trimEnd() + '…' : name;
}

const joined = /[\s([{„“‚‘«"'/\-]$|^$/u;
const closing = /^[\s.,;:!?…)\]}”’»"'/]|^$/u;

/** Puts dictated words where the caret is and never over selected text. False, and nothing changes, when they do not fit. */
export function insertDictation(field: WritingField, text: string, language: DictationLanguage): boolean {
  const words = text.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  const at = field.selectionEnd ?? field.value.length;
  const before = field.value.slice(0, at); const after = field.value.slice(at);
  const spaced = language !== 'zh-CN';
  const part = (spaced && !joined.test(before) && !closing.test(words) ? ' ' : '') + words + (spaced && !closing.test(after) ? ' ' : '');
  if (field.maxLength >= 0 && field.value.length + part.length > field.maxLength) return false;
  field.setSelectionRange(at, at);
  // The browser's own editing keeps Ctrl+Z working. It writes into the field that has the focus.
  if (field.ownerDocument.activeElement === field && typeof document.execCommand === 'function' && document.execCommand('insertText', false, part)) return true;
  field.setRangeText(part, at, at, 'end');
  field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: part }));
  return true;
}
