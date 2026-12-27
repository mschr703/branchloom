import { useUiLanguage } from '../ui-language';
import { projectChatText } from './project-chat-language';

/** Only the local, unanswered message has a status. It never forms part of saved history. */
export function QuestionStatus({ error, onRetry, disabled }: { error?: string; onRetry?: () => void; disabled?: boolean }) {
  const t = projectChatText[useUiLanguage()];
  if (!error) return <small className="project-chat-muted" role="status">{t.checking}</small>;
  return <div role="alert" className="inline-error">{error}
    {onRetry && <> <button type="button" className="text-button" disabled={disabled} onClick={onRetry}>{t.retry}</button></>}
  </div>;
}
