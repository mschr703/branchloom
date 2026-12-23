import type { LanguagePreference } from '../language';
import { comboLabel, comboParts } from '../shortcut-language';
import { ariaShortcut, useShortcuts, type ShortcutId } from '../shortcuts';
import { useUiLanguage } from '../ui-language';

/** The key that works right now. Nothing at all once the person has removed it. */
export function ShortcutKeys({ id, language }: { id: ShortcutId; language: LanguagePreference }) {
  const [combo] = useShortcuts()[id];
  return combo ? <kbd>{comboParts(combo, language).join(' ')}</kbd> : null;
}

/** For a button with its own key: what to add to its title, and the value for screen readers. Both follow every change. */
export function useKeyHints() {
  const language = useUiLanguage();
  const keys = useShortcuts();
  return {
    hint: (id: ShortcutId) => { const [combo] = keys[id]; return combo ? ` (${comboLabel(combo, language)})` : ''; },
    aria: ariaShortcut,
  };
}
