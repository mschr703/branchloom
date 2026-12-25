import { useEffect, useId, useRef, useState } from 'react';
import { Check, CircleAlert, CircleDot, X } from 'lucide-react';
import type { IntegrationItem } from '../../shared/integration-queue';
import type { Away } from '../away';
import { decisionItems } from '../decision-inbox';
import { asksTeam, dayEntries } from '../result-day';
import { reportGroups, returnReport, type ReportGroup, type ReportItem } from '../return-report';
import { readTeamHistory, type TeamHistory } from '../team-changelog';
import { codeLimitFor } from '../team-code-limit';
import { projectActivityText } from '../team-project-language';
import type { AgentFeed } from '../use-agent-feed';
import { useResultCards, type ResultCardSource } from '../use-result-cards';
import { stageReason } from './ResultDay';
import type { ResultStart } from './ResultOverview';
import { returnReportText, sinceText } from './return-report-language';
import { readConfirmedProject } from './useTeamProjectRead';
import './return-report.css';

interface Props extends Pick<ResultCardSource, 'projectId' | 'language' | 'snapshot' | 'remote' | 'items'> {
  away: Away;
  feed: AgentFeed;
  /** Something else fills the page. */
  hidden: boolean;
  onClose: () => void;
  onOpen: (start: ResultStart) => void;
  onCard: (cardId: string) => void;
  onQuestion: (id: string) => void;
  onDecisions: () => void;
  onShow: (visible: boolean) => void;
}

const ROWS = 3, AGAIN = 30_000;
const names = { done: 'Fertig', stuck: 'Hängt', waits: 'Wartet auf dich' } as const satisfies Record<ReportGroup, string>;
const icons: Record<ReportGroup, typeof X> = { done: Check, stuck: CircleAlert, waits: CircleDot };

/** Undefined until the first answer. An adoption that cannot be read is left out, the rest is still true. */
function useQueue({ projectId, snapshot, remote }: Props) {
  const [queue, setQueue] = useState<IntegrationItem[] | null>();
  useEffect(() => {
    if (remote || !snapshot) return;
    let current = true;
    void Promise.resolve().then(() => window.studio.integrationQueue(projectId)).catch(() => null).then(rows => { if (current) setQueue(rows); });
    return () => { current = false; };
  }, [projectId, remote, snapshot]);
  return queue;
}

/** What the server shows this member. Read again only when a run of the team changes, or after a failure. */
function useHistory({ remote, projectId, items, feed, language }: Props) {
  const [history, setHistory] = useState<TeamHistory | null>();
  const [attempt, setAttempt] = useState(0);
  const runs = remote && !feed.loading && !feed.unavailable ? JSON.stringify(items.map(item => [item.id, item.state, item.at])) : null;
  const { workspaceId, expectedMemberId } = remote ?? {};
  useEffect(() => {
    if (runs === null || !workspaceId) return;
    let current = true, timer = 0;
    void readConfirmedProject({ workspaceId, projectId, expectedMemberId }, (scope, { member, project }) => {
      if (project.archived) throw Error();
      return readTeamHistory({ scope, decidesResults: member.role === 'owner', canStartAgent: false, codeLimit: codeLimitFor(member, project) }, 'changelog', projectActivityText[language]);
    }).then(({ data }) => { if (current) setHistory(data); }, () => {
      if (!current) return;
      setHistory(null);
      timer = window.setTimeout(() => setAttempt(count => count + 1), AGAIN);
    });
    return () => { current = false; window.clearTimeout(timer); };
  }, [workspaceId, projectId, expectedMemberId, language, runs, attempt]);
  return runs === null ? null : history;
}

/** One short report after a pause: what was finished, what is stuck and what waits for this person. It asks no agent and costs no tokens. */
export function ReturnReport(props: Props) {
  const { away, projectId, language, snapshot, remote, items, feed, hidden, onClose, onOpen, onCard, onQuestion, onDecisions, onShow } = props;
  const t = returnReportText.speak(language), title = useId();
  const queue = useQueue(props), history = useHistory(props), me = remote?.expectedMemberId ?? feed.pulse?.team?.expectedMemberId;
  const source = useResultCards({ projectId, language, snapshot, remote, items, feed, queue, teamHistory: history ?? undefined }, null, true);
  const lost = remote ? !history : !snapshot;
  const settled = !lost && source.ready && !feed.loading && (!!remote || queue !== undefined && feed.settled);
  // While a source reads again, the last complete report stays. So no line jumps from one kind to another.
  const last = useRef<ReportItem[]>([]);
  if (lost) last.current = [];
  else if (settled) last.current = returnReport(dayEntries(source, me), snapshot && !remote ? decisionItems(snapshot, language) : [], away);
  const report = last.current, visible = !hidden && report.length > 0;
  const told = useRef(false);
  useEffect(() => { onShow(visible); return () => onShow(false); }, [visible]);
  useEffect(() => {
    if (report.length) told.current = true;
    // Everything it named is settled, so it has done its work.
    else if (settled && told.current) { told.current = false; onClose(); }
  });
  if (!visible) return null;

  function line({ id, group, entry, decision }: ReportItem) {
    if (decision) return { id, open: onDecisions, title: decision.title,
      text: decision.kind === 'look' ? t('Fertig, wartet auf deinen Blick') : decision.reason.trim() || decision.nextAction };
    const { row, card, outcome, person } = entry, item = row?.item;
    const other = item && person !== (me ?? '') ? item.agentName : '';
    const why = group === 'done' ? '' : row?.question ? item!.detail ?? item!.label : item?.stuck?.text ?? (card && asksTeam(card) ? outcome.question! : card ? stageReason(card, language) : '');
    return { id, title: group === 'done' ? outcome.sentence ?? entry.title : entry.title, text: [other, why].filter(Boolean).join(': '),
      open: () => row?.question && item?.questionId ? onQuestion(item.questionId) : card ? onOpen({ since: away.since, cardId: id }) : onCard(id) };
  }
  return <section className="return-report" aria-labelledby={title}>
    <header>
      <h2 id={title}>{sinceText(language, away.since, Date.now())}</h2>
      <button type="button" className="icon-button" aria-label={t('Schließen')} title={t('Schließen')} onClick={onClose}><X size={16} aria-hidden /></button>
    </header>
    {reportGroups.map(group => {
      const rows = report.filter(item => item.group === group), Icon = icons[group];
      return rows.length > 0 && <div key={group} data-group={group}>
        <h3><Icon size={14} aria-hidden />{t(names[group])}<span>{rows.length}</span></h3>
        <ul>{rows.slice(0, ROWS).map(line).map(({ id, title, text, open }) => <li key={id}><button type="button" onClick={open}>
          <b><bdi>{title}</bdi></b>{text && <span><bdi>{text}</bdi></span>}</button></li>)}</ul>
      </div>;
    })}
    <button type="button" className="text-button" onClick={() => { onClose(); onOpen({ since: away.since }); }}>{t('Alle Ergebnisse ansehen')}</button>
  </section>;
}
