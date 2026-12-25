import { LOOK, type QuestionLook } from '../shared/question';
import { closeQuestion } from '../shared/close-question';
import { currentLanguage } from './language';
import { questionText } from './question-text';

/** The colors of the app right now, for its small windows. */
export function look(): QuestionLook {
  const root = document.documentElement, style = getComputedStyle(root);
  return Object.fromEntries([['dark', root.dataset.theme === 'dark'], ...LOOK.map(name => [name, style.getPropertyValue(`--${name}`).trim()])]) as QuestionLook;
}

/** Asks in the style of the app instead of the plain window of the system. Callers keep waiting for the answer as before. */
export function installQuestions(): void {
  const plain = window.confirm.bind(window);
  window.confirm = (message = '') => {
    const language = currentLanguage();
    const answer = window.studio?.askQuestion?.({ ...questionText(String(message), language), language, look: look() });
    // Without a clear answer the system asks. Nothing goes on unasked.
    return typeof answer === 'boolean' ? answer : plain(message);
  };
  window.studio?.onCloseAsked?.(agents => {
    const language = currentLanguage();
    return window.studio.askQuestion({ ...closeQuestion(agents, language), danger: true, language, look: look() });
  });
}
