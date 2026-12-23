/** A key press as the window and the web preview report it. */
export interface KeyPress { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }
/** Modifiers in fixed order, then the key: 'Mod+Shift+K', 'F6', 'M'. Mod is Ctrl, or Command on a Mac. */
export type Combo = string;

const named = /^(?:F(?:[1-9]|1\d|2[0-4])|Enter|Space|Arrow(?:Up|Down|Left|Right)|Home|End|Page(?:Up|Down)|Insert|Delete|Plus)$/;
const letterOrDigit = /^[A-Z0-9]$/;

function keyName({ key, code = '' }: KeyPress): string | null {
  // Shift turns a digit into a sign that differs per country. Its place on the keyboard does not.
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^[a-z]$/i.test(key)) return key.toUpperCase();
  // Cyrillic keyboards and Option on a Mac write other letters. The place of the key still names the Latin one.
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (key === '+') return 'Plus';
  if (key === ' ') return 'Space';
  if ([...key].length === 1) return /\s|\p{C}/u.test(key) ? null : key.toUpperCase();
  return named.test(key) ? key : null;
}

/** Null for modifiers on their own, keys that must keep their meaning, and AltGr, which Windows reports as Ctrl with Alt. */
export function comboOf(press: KeyPress): Combo | null {
  const mod = press.ctrlKey || press.metaKey;
  const key = mod && press.altKey ? null : keyName(press);
  if (!key) return null;
  // A sign such as ? already contains the Shift it may need on this keyboard.
  const shift = press.shiftKey && (letterOrDigit.test(key) || named.test(key) && key !== 'Plus');
  return (mod ? 'Mod+' : '') + (press.altKey ? 'Alt+' : '') + (shift ? 'Shift+' : '') + key;
}

/** The middle button and the two at the side. Left and right keep their meaning. */
export const mouseCombo = (button: number): Combo | null => ({ 1: 'Mouse3', 3: 'Mouse4', 4: 'Mouse5' } as Record<number, Combo>)[button] ?? null;

export function isCombo(value: unknown): value is Combo {
  if (typeof value !== 'string') return false;
  if (/^Mouse[345]$/.test(value)) return true;
  const key = value.replace(/^(?:Mod\+|Alt\+)?(?:Shift\+)?/, '');
  return letterOrDigit.test(key) || named.test(key) || [...key].length === 1 && key !== '+' && !/\s|\p{C}/u.test(key) && key === key.toUpperCase();
}
