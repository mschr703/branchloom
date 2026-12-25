import { createContext, useCallback, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MessageCircle, PanelsTopLeft, X } from 'lucide-react';
import { useUiLanguage } from '../ui-language';
import { isWhiteboardStep } from './WhiteboardShortcuts';
import './whiteboard-chat.css';

const strings = {
  de: ['Privat besprechen', 'Whiteboard', 'Auswahl aus dem Chat entfernen', 'Agent wählen', 'Team-Manager', 'Auswahl im privaten Chat', 'Manager wird geprüft…'],
  en: ['Discuss privately', 'Whiteboard', 'Remove selection from chat', 'Choose agent', 'Team manager', 'Selection in private chat', 'Checking manager…'],
  fr: ['Discuter en privé', 'Tableau blanc', 'Retirer la sélection du chat', 'Choisir un agent', 'Responsable IA', 'Sélection dans le chat privé', 'Vérification du responsable…'],
  'zh-CN': ['私下讨论', '白板', '从聊天中移除所选内容', '选择智能体', '团队助手', '已在私聊中选择', '正在检查团队助手…'],
  ru: ['Обсудить лично', 'Доска', 'Убрать выделение из чата', 'Выбрать агента', 'Менеджер команды', 'Выделение в личном чате', 'Проверка менеджера…'],
} as const;
export const useSelectionLabels = () => strings[useUiLanguage()];

type Bridge = {
  slot: HTMLDivElement | null;
  owner?: string;
  open(id: string): void;
  release(id: string): void;
  finish(id: string): void;
};
export const WhiteboardChat = createContext<Bridge | null>(null);

/** Only the right to render is lifted into the shell. The conversation, its sources
 * and its authorization checks belong to the whiteboard that opened it. */
export function useWhiteboardChatHost(page: string | null | undefined, visible: boolean, activate: () => boolean, close?: () => void) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [source, setSource] = useState<{ page: string; id: string }>();
  const owner = visible && page && source?.page === page ? source.id : undefined;
  const latestOwner = useRef(owner);
  useLayoutEffect(() => { latestOwner.current = owner; }, [owner]);
  const release = useCallback((id: string) => setSource(old => old?.id === id ? undefined : old), []);
  useLayoutEffect(() => {
    if (!visible || page !== source?.page) setSource(undefined);
  }, [visible, page, source?.page]);
  return {
    active: !!owner,
    setSlot,
    bridge: { slot, owner, release, finish(id: string) {
      // A late source check must not close another conversation.
      if (latestOwner.current !== id) return;
      release(id);
      close?.();
    }, open(id: string) {
      if (page && slot && activate()) setSource({ page, id });
    } },
  };
}

export function useSelectionChat(enabled = true) {
  const host = useContext(WhiteboardChat);
  const id = useId();
  const release = host?.release;
  useLayoutEffect(() => {
    if (!enabled) release?.(id);
    return () => release?.(id);
  }, [id, release, enabled]);
  return {
    hosted: !!host, active: host?.owner === id, target: host?.owner === id ? host.slot : null,
    open: () => host?.open(id), remove: () => release?.(id), finish: () => host?.finish(id),
  };
}

/** A conversation of the whiteboard in the place of the private chat. */
export function WhiteboardChatFrame({ chat, label, context, close, onClose, children }: {
  chat: ReturnType<typeof useSelectionChat>; label: string; /** What the conversation is about. */ context: ReactNode;
  close: string; onClose: () => void; children: ReactNode;
}) {
  const first = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (chat.target) focusChat(first.current);
  }, [chat.target]);
  return chat.target && createPortal(<section className="wb-chat-private" aria-label={label} ref={first}
    onKeyDown={event => { if (event.key !== 'Escape' && !isWhiteboardStep(event)) event.stopPropagation(); }}>
    <div className="wb-chat-context">
      <PanelsTopLeft size={15} aria-hidden />
      {context}
      <button type="button" className="icon-button" aria-label={close} title={close} onClick={() => { chat.remove(); onClose(); }}><X size={15} aria-hidden /></button>
    </div>
    <div className="wb-chat-thread">{children}</div>
  </section>, chat.target);
}
const focusChat = (frame: Element | null | undefined) => frame?.querySelector<HTMLElement>('select:enabled,textarea:enabled')?.focus({ preventScroll: true });

export function WhiteboardChatPanel({ chat, titles, children, onOpen, inline, disabled }: {
  chat: ReturnType<typeof useSelectionChat>; titles: string[]; children: ReactNode;
  onOpen?: () => void; inline?: ReactNode; disabled?: boolean;
}) {
  const t = useSelectionLabels();
  const button = useRef<HTMLButtonElement>(null);
  if (!chat.hosted) return <>{inline ?? children}</>;
  return <>
    <button ref={button} className="secondary-button wb-chat-open" type="button" disabled={disabled}
      aria-expanded={chat.active} onClick={() => {
        if (chat.active) focusChat(chat.target);
        else { onOpen?.(); chat.open(); }
      }}><MessageCircle size={15} aria-hidden />{chat.active ? t[5] : t[0]}</button>
    <WhiteboardChatFrame chat={chat} label={t[5]} close={t[2]} onClose={() => button.current?.focus()} context={<details><summary>{t[1]} · {titles.length} <span>{titles[0]}</span></summary>
      <ul>{titles.map((title, i) => <li key={i}>{title}</li>)}</ul>
    </details>}>{children}</WhiteboardChatFrame>
  </>;
}
