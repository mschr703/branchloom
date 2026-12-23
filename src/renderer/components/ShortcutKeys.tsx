import type { LanguagePreference } from '../language';
import { comboParts } from '../shortcut-language';
import { useShortcuts, type ShortcutId } from '../shortcuts';

/** The key that works right now. Nothing at all once the person has removed it. */
export function ShortcutKeys({ id, language }: { id: ShortcutId; language: LanguagePreference }) {
  const [combo] = useShortcuts()[id];
  return combo ? <kbd>{comboParts(combo, language).join(' ')}</kbd> : null;
}
