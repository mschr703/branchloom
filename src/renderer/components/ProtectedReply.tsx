import { useLayoutEffect, useRef, useState } from 'react';
import { Bot, LockKeyhole } from 'lucide-react';
import { sameMessageText, type TeamProjectMessage } from '../../shared/team-project-discussion';
import { languageLocale } from '../language';
import { readManagerPost, type Mentionable } from '../team-mentions';
import { useUiLanguage } from '../ui-language';
import { managerDescriptionsText } from './manager-descriptions-language';
import { questionLabel } from './manager-question-language';
import { managerReplyLabel } from './manager-reply-language';
import { ModelAnswerText } from './ModelAnswerText';
import { MentionText } from './TeamMentions';
import { teamMentionText } from './team-mentions-language';
import './manager-questions.css';

/** A message as this member may see it. The server has already left out what the member must not read. */
export function MessageText({ message, people = [], me = '' }: { message: TeamProjectMessage; people?: readonly Mentionable[]; me?: string }) {
  const t = managerReplyLabel(useUiLanguage()), mention = teamMentionText.useText();
  const byManager = message.usesDescriptions ? null : readManagerPost(message.body);
  if (byManager) return <>
    <small className="team-manager-post"><Bot size={13} aria-hidden />{mention('Antwort vom Manager')} · <bdi>{byManager.agent}</bdi></small>
    <p dir="auto"><ModelAnswerText text={byManager.text} /></p>
  </>;
  if (!message.usesDescriptions) return <p><bdi><MentionText text={message.body} people={people} me={me} /></bdi></p>;
  return <>
    <p>{message.protectedBody === undefined ? t('restricted') : <bdi><MentionText text={message.protectedBody} people={people} me={me} /></bdi>}</p>
    {message.protectedBody !== undefined && <small className="protected-message-audience"><LockKeyhole size={12} aria-hidden />{t('audience')}</small>}
  </>;
}

type Props = {
  scope: { workspaceId: string; projectId: string; expectedMemberId: string };
  source: TeamProjectMessage;
  prepared: string;
  ready: boolean;
  onWork?: (held: boolean) => void;
  onError: (reason: unknown) => void;
  onSent: () => void;
  onClose: () => void;
};

/** An answer from card descriptions to an ordinary message. It has its own editor and never enters the open composer or its outbox. */
export function ProtectedReply({ scope, source, prepared, ready, onWork, onError, onSent, onClose }: Props) {
  const language = useUiLanguage();
  const t = managerDescriptionsText.useText(), label = questionLabel(language);
  const [text, setText] = useState(prepared);
  const [state, setState] = useState<'ready' | 'sending' | 'unknown'>('ready');
  const mutationId = useRef('');
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => input.current?.focus(), []);
  const held = !!text.trim();
  useLayoutEffect(() => {
    onWork?.(held);
    return () => onWork?.(false);
  }, [held, onWork]);
  async function send() {
    if (state === 'sending' || !ready || !held) return;
    const protectedBody = text.trim();
    // After an unclear end the text is locked. The same number with the same text can appear only once.
    mutationId.current ||= crypto.randomUUID();
    setState('sending');
    try {
      const { message } = await window.studio.postTeamProjectMessage({ ...scope, topicCardId: source.topicCardId, mutationId: mutationId.current, protectedBody });
      if (message.mutationId !== mutationId.current || message.projectId !== scope.projectId || message.authorId !== scope.expectedMemberId ||
        message.topicCardId !== source.topicCardId || !sameMessageText(message, { protectedBody })) throw Error();
      onSent();
    } catch (reason) { setState('unknown'); onError(reason); }
  }
  return <section className="manager-questions manager-question-answer" aria-label={t('Geschützt antworten')}>
    <span><bdi>{source.authorName}</bdi> · <time dateTime={source.createdAt}>{new Date(source.createdAt).toLocaleString(languageLocale(language),
      { dateStyle: 'short', timeStyle: 'short' })}</time></span>
    <MessageText message={source} />
    <label>{t('Geschützt antworten')}<textarea ref={input} value={text} rows={4} maxLength={2000} disabled={state !== 'ready' || !ready}
      onChange={event => setText(event.currentTarget.value)} /></label>
    <small>{t('Den Text sehen im Team nur Mitglieder, die Agenten starten dürfen. Alle anderen sehen nur, dass es eine Antwort gibt.')}</small>
    {state === 'unknown' && <p role="alert">{t('Es ist nicht sicher, ob die Antwort angekommen ist. Sende sie noch einmal, sie erscheint nur einmal.')}</p>}
    <button type="button" className="secondary-button small" disabled={state === 'sending' || !ready || !held} onClick={() => void send()}>
      {state === 'sending' ? label('sending') : t('Geschützt senden')}</button>
    <button type="button" className="text-button" disabled={state === 'sending'}
      onClick={() => { if (!held || window.confirm(t('Der geschützte Entwurf geht verloren. Trotzdem verlassen?'))) onClose(); }}>{label('close')}</button>
  </section>;
}
