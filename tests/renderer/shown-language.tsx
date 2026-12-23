import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { vi } from 'vitest';
import { coreFailures } from '../../src/renderer/core-failures';
import type { LanguagePreference } from '../../src/renderer/language';
import type { Phrases } from '../../src/renderer/phrase-book';
import { UiLanguageContext } from '../../src/renderer/ui-language';

let root: ReturnType<typeof createRoot> | undefined;

/** Renders the content in one language with every foldable part open. */
export async function show(language: LanguagePreference, studio: object, content: ReactNode): Promise<HTMLElement> {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  const host = document.body.appendChild(document.createElement('div'));
  await act(async () => { root = createRoot(host); root.render(<UiLanguageContext.Provider value={language}>{content}</UiLanguageContext.Provider>); });
  await openAll(host);
  return host;
}

/** Some parts load only once they are opened. */
export async function openAll(host: HTMLElement) {
  for (const details of host.querySelectorAll('details')) await act(async () => { details.open = true; details.dispatchEvent(new Event('toggle')); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

export async function press(host: HTMLElement, selector: string) {
  const button = host.querySelector<HTMLElement>(selector);
  if (!button) throw new Error(`Nothing to press: ${selector}`);
  await act(async () => { button.click(); });
  await openAll(host);
}

export async function clearShown() {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  Reflect.deleteProperty(window, 'studio');
  vi.unstubAllGlobals();
}

/** Every piece of text and every spoken label on its own, so that member text can be told apart. */
export function pieces(host: HTMLElement): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) found.push(node.textContent!.trim());
  for (const element of host.querySelectorAll('*')) for (const name of ['aria-label', 'title', 'placeholder', 'alt']) found.push(element.getAttribute(name) ?? '');
  return found.filter(Boolean);
}

/** What is still German on the page although nobody but the interface wrote it. */
export function leftInGerman(host: HTMLElement, language: LanguagePreference, text: { book: Phrases; message: (language: LanguagePreference, reason: unknown) => string }, members: readonly string[]): string[] {
  const phrases = new Set(Object.keys(text.book).filter(key => !key.includes('{') && text.message(language, key) !== key));
  // A German word can also hide inside a translated sentence, for example as its value.
  const hidden = (piece: string) => piece.split(/[^\p{L}-]+/u).some(word => /^\p{Ll}{5}/u.test(word) && phrases.has(word));
  return pieces(host).filter(piece => !members.some(word => piece.includes(word)) && (phrases.has(piece) || hidden(piece) || /[äöüßÄÖÜ„]/.test(piece)));
}

/** Reports of the main process that reached the page without being translated. */
export const failuresInEnglish = (host: HTMLElement) => pieces(host).filter(piece => Object.hasOwn(coreFailures, piece));
