import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUp, Bot, MessageCircle } from 'lucide-react';
import { MAX_TALK_QUESTION, type WhiteboardTalkInput, type WhiteboardTalkReply } from '../../shared/whiteboard-talk';
import { failureText } from '../failure-text';
import { shownFailure } from '../phrase-book';
import { sendsMessage } from '../shortcuts';
import { useUiLanguage } from '../ui-language';
import { stillThere } from '../whiteboard-proposal-parts';
import { boardTalks, KEPT_EXCHANGES, openProposal, talkHistory, type BoardExchange } from '../whiteboard-talks';
import { useWorkspaceText } from '../workspace-language';
import { agentLabels } from './agent-language';
import { ideasCopy } from './ideas-language';
import { useSelectionChat, WhiteboardChatFrame } from './WhiteboardChat';
import { useProposedAreas } from './WhiteboardPlaces';
import { useWhiteboardProposal, WhiteboardProposal } from './WhiteboardProposal';
import { useWhiteboardRecipient } from './WhiteboardRecipient';
import { useProposalText } from './whiteboard-proposal-language';
import { useWhiteboardTalkText } from './whiteboard-talk-language';
import './idea-composer.css';
import './team-typing.css';
import './whiteboard-talk.css';

type Question = Pick<WhiteboardTalkInput, 'boardId' | 'question' | 'plan' | 'history' | 'proposal'>;
type Review = Parameters<typeof useWhiteboardProposal>;

/** One conversation about the open whiteboard and everything inside of it. */
export function useWhiteboardTalk({ scope, boardId, where, board, titleOf, look, drawAreas, send, refused, goTo }: {
  /** The project and whoever asks. */ scope: string;
  boardId: string | null; /** The name of the open whiteboard. */ where: string;
  board: Review[1]; titleOf: Review[2]; look?: Review[3]; drawAreas?: Review[4];
  /** Missing while nobody can answer. */ send?: (question: Question) => Promise<WhiteboardTalkReply>;
  /** The sentence for a question that was refused because somebody else would answer now. */ refused: (message: string) => string | undefined;
  goTo: (boardId: string | null) => void;
}) {
  const t = useWhiteboardTalkText();
  const chat = useSelectionChat();
  const talk = boardTalks.use(scope), { exchanges, message, busy, unseen } = talk;
  const change = (patch: Partial<typeof talk>) => boardTalks.change(scope, patch);
  const review = useWhiteboardProposal([scope, 'talk', boardId ?? ''].join('|'), board, titleOf, look, drawAreas);
  /** Opened to plan, an empty field is enough. */
  const [planning, setPlanning] = useState(false);
  const proposal = openProposal(exchanges);
  const [wanted, setWanted] = useState<BoardExchange>();
  useEffect(() => {
    if (!wanted || wanted.boardId !== boardId) return;
    setWanted(undefined);
    review.offer(wanted.reply!.proposal);
  }, [wanted, boardId]);
  useLayoutEffect(() => { if (unseen && chat.active) change({ unseen: false }); }, [unseen, chat.active]);

  async function ask(plan: boolean) {
    const question = message.trim();
    if (busy || !send || (!plan && !question)) return;
    const exchange: BoardExchange = { question, boardId, where, ...(plan && { plan: true }) };
    change({ exchanges: [...exchanges, exchange].slice(-KEPT_EXCHANGES), message: '', busy: true, error: '' });
    setPlanning(false);
    // Meanwhile an earlier proposal may have been settled, so this one takes its place in what is there now.
    const before = () => (boardTalks.get(scope)?.exchanges ?? []).slice(0, -1);
    try {
      const reply = await send({ boardId, question, history: talkHistory(exchanges, t.plan), ...(plan && { plan: true }), ...(review.chosen.length && { proposal: review.chosen }) });
      change({ exchanges: [...before(), { ...exchange, reply }], busy: false, unseen: true });
    } catch (reason) {
      const failure = failureText(reason);
      // The question goes back into the field, so that it can be sent again.
      change({ exchanges: before(), message: question, busy: false, error: refused(failure) ?? failure });
      setPlanning(plan);
    }
  }
  const settle = (settled: BoardExchange['settled']) => {
    review.discard();
    change({ exchanges: exchanges.map(item => item === proposal ? { ...item, settled } : item) });
  };
  return {
    talk, change, chat, proposal, planning, ready: !!send, ask,
    /** Saved, and not taken back since. */
    applies: ({ settled, reply }: BoardExchange) => settled === 'applied' && !!reply && stillThere(reply.proposal, board),
    review: { ...review, discard: () => settle('discarded') }, applied: () => settle('applied'),
    open(plan: boolean) { setPlanning(plan); chat.open(); },
    /** A proposal belongs to the whiteboard it was made for. */
    show(next = proposal) {
      if (!next) return;
      if (next.boardId !== boardId) goTo(next.boardId);
      setWanted(next);
    },
    restart() { review.discard(); change({ exchanges: [], error: '' }); },
  };
}
type Talk = ReturnType<typeof useWhiteboardTalk>;

/** The person's own Whiteboard asks the workflow agent on this device. */
export function useOwnWhiteboardTalk({ projectId, ...place }: { projectId: string } & Pick<Parameters<typeof useWhiteboardTalk>[0], 'boardId' | 'where' | 'board' | 'titleOf' | 'goTo'>) {
  const { exchanges, recipientKey } = boardTalks.use(projectId);
  const recipient = useWhiteboardRecipient(exchanges.length > 0, { to: recipientKey, keep: key => boardTalks.change(projectId, { recipientKey: key }) });
  const { key } = recipient;
  const talk = useWhiteboardTalk({ ...place, scope: projectId, drawAreas: useProposedAreas(), refused: recipient.refused, send: key ? question => {
    recipient.accept();
    return window.studio.discussWhiteboardLevel({ projectId, recipientKey: key, ...question });
  } : undefined });
  return { ...talk, recipient };
}

/** A new proposal opens by itself while the canvas is free. Otherwise it waits in the conversation and interrupts nothing. */
export function useArrivingProposal({ talk, review, show }: Talk, free: boolean, boardId: string | null) {
  const last = talk.exchanges.at(-1), known = useRef(last?.reply);
  useEffect(() => {
    if (known.current === last?.reply) return;
    known.current = last?.reply;
    if (last?.reply?.proposal.length && last.boardId === boardId && (free || review.open)) show(last);
  }, [last?.reply]);
}

/** Both ways to the agent, always with their name. In the open conversation the first one stands at the field. */
export function WhiteboardTalkButtons({ talk: { talk, chat, open }, disabled }: { talk: Talk; disabled: boolean }) {
  const t = useWhiteboardTalkText();
  if (!chat.hosted) return null;
  return <div className="wb-talk-buttons">
    {!chat.active && <button type="button" className="secondary-button" data-wb-talk="plan" title={t.planHint} disabled={disabled || talk.busy} onClick={() => open(true)}>
      <Bot size={16} aria-hidden="true" />{t.plan}</button>}
    <button type="button" className={'secondary-button' + (talk.unseen ? ' is-new' : '')} data-wb-talk="ask" aria-expanded={chat.active} disabled={disabled && !chat.active} onClick={() => { if (chat.active) chat.finish(); else open(false); }}>
      <MessageCircle size={16} aria-hidden="true" />{talk.busy && !chat.active ? t.answering : talk.unseen ? t.unseen : t.talk}</button>
  </div>;
}

export function WhiteboardTalk({ talk: state, where, team, free, saving, blocked: unavailable = false, onApply, onShow, onReveal, onOpenBox, children }: {
  talk: Talk; /** The name of the open whiteboard. */ where: string; team?: boolean;
  /** Nothing else is open on the canvas. */ free: boolean; saving: boolean; /** Nothing can be saved now. */ blocked?: boolean;
  onApply: () => void; onShow: (boxes: string[]) => void;
  /** Set while the chat covers the canvas. */ onReveal?: () => void;
  onOpenBox: (id: string) => void; /** Who answers. */ children: ReactNode;
}) {
  const t = useWhiteboardTalkText(), tx = useWorkspaceText(), language = useUiLanguage();
  const proposalText = useProposalText();
  const { talk: { exchanges, message, busy, error }, change, chat, review, proposal, planning, ready, ask } = state;
  const thread = useRef<HTMLOListElement>(null), field = useRef<HTMLTextAreaElement>(null), told = team ? t.team : t.own;
  const last = exchanges.at(-1);
  useLayoutEffect(() => {
    // An answer begins where the person is reading. While it is on its way, the question stays in sight.
    const page = thread.current?.parentElement, item = thread.current?.lastElementChild;
    if (page && item) page.scrollTop += item.getBoundingClientRect().top - page.getBoundingClientRect().top - 10;
  }, [exchanges.length, last?.reply, chat.active]);
  useLayoutEffect(() => { if (planning) field.current?.focus({ preventScroll: true }); }, [planning]);
  const blocked = busy || !ready || saving;
  return <WhiteboardChatFrame chat={chat} label={t.title} close={t.close} onClose={() => document.querySelector<HTMLElement>('[data-wb-talk="ask"]')?.focus()}
    context={<><strong className="wb-talk-where">{where}</strong>
      {exchanges.length > 0 && !busy && <button type="button" className="text-button wb-talk-restart" onClick={state.restart}>{t.restart}</button>}</>}>
    <div className="wb-talk"><div className="wb-talk-scroll">
      {exchanges.length ? <ol className="wb-talk-thread" ref={thread} aria-label={t.title}>{exchanges.map((item, i) => <li key={i}>
        <p className="is-user"><strong className="sr-only">{ideasCopy[language].you}: </strong>{item.plan && <span><Bot size={13} aria-hidden="true" />{t.plan}</span>}{item.question}
          {item.where !== where && <small>{item.where}</small>}</p>
        {item.reply ? <Answer reply={item.reply} withheld={told.withheld} onOpenBox={onOpenBox} />
          : <div role="status" className="team-typing"><i aria-hidden="true"><i /><i /><i /></i><span>{t.answering}</span></div>}
        {state.applies(item) && <p className="wb-talk-note" role="status">{team ? proposalText.teamApplied + (proposalText.teamUndo && ' ' + proposalText.teamUndo) : proposalText.applied}</p>}
        {item === proposal && !review.open && <p className="wb-talk-note"><button type="button" className="secondary-button" disabled={!free} onClick={() => state.show()}>{t.view}</button>
          {!free && <small>{t.blocked}</small>}</p>}
      </li>)}</ol> : <p className="wb-talk-intro">{t.intro}</p>}
      {review.open && <WhiteboardProposal review={review} team={team} folded busy={saving} blocked={busy || unavailable} onApply={onApply} onShow={onShow} onReveal={onReveal} />}
      </div>
      <div className="wb-talk-composer">
        {error && <p className="wb-impact-error" role="alert">{shownFailure(language, error)}</p>}
        <form className="ideas-ask" onSubmit={event => { event.preventDefault(); void ask(planning); }}>
          <textarea ref={field} rows={2} aria-label={t.label} maxLength={MAX_TALK_QUESTION} value={message} disabled={busy} placeholder={planning ? t.wishHint : t.askHint}
            onChange={event => change({ message: event.target.value, error: '' })} onKeyDown={event => {
              if (!sendsMessage(event)) return;
              event.preventDefault();
              if (!event.repeat && !blocked) event.currentTarget.form?.requestSubmit();
            }} />
          <div className="ideas-ask-tools">
            <button type="button" className={planning ? 'primary-button' : 'secondary-button'} title={t.planHint} disabled={blocked} onClick={() => void ask(true)}><Bot size={15} aria-hidden="true" />{t.plan}</button>
            <button type="submit" className="ideas-ask-send" title={t.send} aria-label={t.send} disabled={blocked || (!planning && !message.trim())}><ArrowUp size={16} strokeWidth={2.2} aria-hidden="true" /></button>
          </div>
        </form>
        {children}
        <details className="wb-source-scope"><summary>{tx('Was erhält der Agent?')}</summary><small>{told.sent}</small></details>
      </div>
    </div>
  </WhiteboardChatFrame>;
}

function Answer({ reply, withheld, onOpenBox }: { reply: WhiteboardTalkReply; withheld: (n: number) => string; onOpenBox: (id: string) => void }) {
  const t = useWhiteboardTalkText(), { refused } = useProposalText(), language = useUiLanguage();
  return <div className="wb-talk-answer">
    <p><strong className="sr-only">{agentLabels(language)('agent')}: </strong>{reply.answer}</p>
    {reply.cited.length > 0 && <div className="wb-cited-sources"><small>{t.cited}</small>
      {reply.cited.map(({ id, title }) => <button key={id} type="button" onClick={() => onOpenBox(id)}>{title}</button>)}</div>}
    {reply.sources.length > 0 && <small>{t.sources}: {reply.sources.map(source => source.title).join(' · ')}</small>}
    {reply.proposalRefused && <p className="wb-talk-note">{refused}</p>}
    {reply.withheld > 0 && <small>{withheld(reply.withheld)}</small>}
    {reply.left > 0 && <small>{t.left(reply.left)}</small>}
  </div>;
}
