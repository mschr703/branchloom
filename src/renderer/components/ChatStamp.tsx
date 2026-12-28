import type { ReactNode } from 'react';
import { Bot, PenTool } from 'lucide-react';
import { chatTime } from '../../shared/chat-time';
import { languageLocale, type LanguagePreference } from '../language';
import { useUiLanguage } from '../ui-language';
import { BranchloomMark } from './BranchloomMark';
import { projectChatText } from './project-chat-language';
import { useChatPortraits } from './use-chat-portraits';
import { memberMonogram, Portrait } from './TeamProfile';
import './chat-stamp.css';

const missing = { de: 'Uhrzeit unbekannt', en: 'Time unknown', fr: 'Heure inconnue', 'zh-CN': '时间未知', ru: 'Время неизвестно' };
const ended = { de: 'Lauf beendet', en: 'Run ended', fr: 'Exécution terminée', 'zh-CN': '运行结束', ru: 'Запуск завершён' };

/** Only an active, verified team view may look up its own photo. Never store it with a private message. */
export function useOwnChatPortrait(active: boolean, workspaceId: string, projectId: string, memberId: string) {
  const picture = useChatPortraits(active, workspaceId, projectId, memberId, [{ authorId: memberId }]).get(memberId)?.picture;
  return picture ? <Portrait value={picture} /> : undefined;
}

type ClockProps = { at?: string | null; language?: LanguagePreference; narrow?: boolean; runEnd?: boolean };

export function ChatTime({ at, language, narrow, runEnd }: ClockProps) {
  const ui = useUiLanguage();
  const lang = language ?? ui;
  const instant = chatTime(at);
  if (!instant) return <span className="chat-unknown">{missing[lang]}</span>;
  const date = new Date(instant), locale = languageLocale(lang);
  const full = (runEnd ? ended[lang] + ' · ' : '') + date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'long' });
  return <time className="chat-clock" dateTime={instant} title={full} aria-label={full} tabIndex={0}>
    {date.toLocaleTimeString(locale, { timeStyle: 'short', ...(narrow && { hourCycle: 'h23' as const }) })}
  </time>;
}

type StampProps = ClockProps & {
  role: 'user' | 'agent' | 'manager' | 'design';
  name?: ReactNode;
  before?: string | null;
  pending?: boolean;
  picture?: ReactNode;
  extra?: ReactNode;
};

/** Alternating conversations show the speaker above each message. The team log also groups nearby messages. */
export function ChatStamp({ at, before, language, role, name, extra, pending, picture, runEnd }: StampProps) {
  const ui = useUiLanguage();
  const lang = language ?? ui;
  const instant = chatTime(at), previous = chatTime(before);
  const day = instant && new Date(instant);
  const newDay = day && (!previous || day.toDateString() !== new Date(previous).toDateString());
  const label = name ?? projectChatText[lang].you;
  const initials = typeof label === 'string' ? memberMonogram(label) : '';
  return <>
    {newDay && <span className="chat-new-day">{day.toLocaleDateString(languageLocale(lang), { dateStyle: 'medium' })}</span>}
    <span className="chat-stamp" data-speaker={role}>
      <span className={'chat-face' + (role === 'manager' ? ' project-chat-avatar' : '')} aria-hidden="true">
        {picture ?? (role === 'manager' ? <BranchloomMark /> : role === 'user' ? initials
          : role === 'design' ? <PenTool size={15} /> : <Bot size={16} />)}
      </span>
      <bdi className="chat-who">{label}</bdi>
      {extra}
      {!pending && <ChatTime at={at} language={lang} runEnd={runEnd} />}
    </span>
  </>;
}
