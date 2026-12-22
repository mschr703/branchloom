import { useEffect, useId, useState } from 'react';
import { X } from 'lucide-react';
import { LANGUAGE_CHOICE_EVENT, LANGUAGE_OPTIONS, storedLanguage, type LanguagePreference } from '../language';
import './language-suggestion.css';

const seenKey = 'branchloom:language-suggestion';
const prompts = {
  de: { question: 'Branchloom auf Deutsch verwenden?', accept: 'Auf Deutsch wechseln', decline: 'Nein, danke', close: 'Schließen' },
  en: { question: 'Use Branchloom in English?', accept: 'Switch to English', decline: 'No, thanks', close: 'Close' },
  fr: { question: 'Utiliser Branchloom en français ?', accept: 'Passer au français', decline: 'Non, merci', close: 'Fermer' },
  'zh-CN': { question: '使用简体中文版 Branchloom？', accept: '切换到简体中文', decline: '不用了，谢谢', close: '关闭' },
  ru: { question: 'Использовать Branchloom на русском?', accept: 'Перейти на русский', decline: 'Нет, спасибо', close: 'Закрыть' },
} satisfies Record<LanguagePreference, { question: string; accept: string; decline: string; close: string }>;

function displayLanguage(tag: string): LanguagePreference | undefined {
  const locale = new Intl.Locale(tag);
  const script = locale.maximize().script;
  // Match regional variants, but never offer Simplified Chinese for a Traditional Chinese UI.
  return LANGUAGE_OPTIONS.find(({ value }) => {
    const supported = new Intl.Locale(value).maximize();
    return locale.language === supported.language && script === supported.script;
  })?.value;
}

export function LanguageSuggestion({ language, onChange }: {
  language: LanguagePreference;
  onChange: (value: LanguagePreference) => void;
}) {
  const [target, setTarget] = useState<LanguagePreference>();
  const heading = useId();

  useEffect(() => {
    let active = true;
    function stop() {
      active = false;
      setTarget(undefined);
    }
    async function suggest() {
      try {
        const storage = window.localStorage;
        if (storedLanguage(storage) || storage.getItem(seenKey)) return;
        const tag = await window.studio?.windowsDisplayLanguage?.();
        if (!active || !tag || storedLanguage(storage) || storage.getItem(seenKey)) return;
        const next = displayLanguage(tag);
        if (!next || next === language) return;
        // Record the offer itself, so closing the app or installing an update cannot repeat it.
        storage.setItem(seenKey, 'seen');
        setTarget(next);
      } catch {
        // Skip the offer if Windows or persistent storage is unavailable.
      }
    }
    window.addEventListener(LANGUAGE_CHOICE_EVENT, stop);
    void suggest();
    return () => {
      active = false;
      window.removeEventListener(LANGUAGE_CHOICE_EVENT, stop);
    };
  }, [language]);

  if (!target || target === language) return null;
  const t = prompts[target];
  return <aside className="language-suggestion" lang={target} aria-labelledby={heading}>
    <strong id={heading} role="status">{t.question}</strong>
    <button className="icon-button" type="button" aria-label={t.close} onClick={() => setTarget(undefined)}>
      <X aria-hidden="true" size={16} />
    </button>
    <div className="language-suggestion-actions">
      <button className="primary-button" type="button" onClick={() => { setTarget(undefined); onChange(target); }}>{t.accept}</button>
      <button className="text-button" type="button" onClick={() => setTarget(undefined)}>{t.decline}</button>
    </div>
  </aside>;
}
