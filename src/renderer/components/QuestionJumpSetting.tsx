import type { LanguagePreference } from '../language';
import { setQuestionJump, useQuestionJumpChoice } from '../question-jump';

const copy: Record<LanguagePreference, { title: string; hint: string; choice: string; jumped: (title: string) => string }> = {
  de: { title: 'Zu offenen Fragen springen',
    hint: 'Branchloom wechselt zu einer neuen Frage, sobald ein laufender Agent wirklich auf deine Antwort wartet. Nie, während du tippst oder ein Fenster offen ist.',
    choice: 'Automatisch hinspringen', jumped: title => `„${title}“ wartet auf deine Antwort. Deshalb wurde die Ansicht gewechselt.` },
  en: { title: 'Jump to open questions',
    hint: 'Branchloom switches to a new question as soon as a running agent really waits for your answer. Never while you type or a dialog is open.',
    choice: 'Jump there automatically', jumped: title => `“${title}” is waiting for your answer, so the view was switched.` },
  fr: { title: 'Aller aux questions ouvertes',
    hint: 'Branchloom passe à une nouvelle question dès qu’un agent en cours attend réellement votre réponse. Jamais pendant que vous écrivez ou qu’une fenêtre est ouverte.',
    choice: 'Y aller automatiquement', jumped: title => `« ${title} » attend votre réponse. La vue a donc changé.` },
  'zh-CN': { title: '跳转到未回答的问题', hint: '当运行中的智能体确实在等待你的回答时，Branchloom 会切换到新的问题。你正在输入或有窗口打开时不会跳转。',
    choice: '自动跳转', jumped: title => `“${title}”正在等待你的回答，因此已切换视图。` },
  ru: { title: 'Переходить к открытым вопросам',
    hint: 'Branchloom переключается на новый вопрос, когда работающий агент действительно ждёт вашего ответа. Никогда во время ввода текста или при открытом окне.',
    choice: 'Переходить автоматически', jumped: title => `«${title}» ждёт вашего ответа, поэтому вид переключён.` },
};

export const questionJumpCopy = (language: LanguagePreference) => copy[language];

export function QuestionJumpSetting({ language }: { language: LanguagePreference }) {
  const t = copy[language];
  const enabled = useQuestionJumpChoice();
  return <div className="app-language-settings question-jump-settings"><div><h4 id="app-question-jump-heading">{t.title}</h4>
    <p id="app-question-jump-hint">{t.hint}</p></div>
    <label><input type="checkbox" checked={enabled} aria-describedby="app-question-jump-hint" onChange={event => setQuestionJump(event.target.checked)} />{t.choice}</label>
  </div>;
}
