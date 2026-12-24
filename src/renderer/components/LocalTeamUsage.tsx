import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { codexTokenUsage, type LocalTeamUsagePage, type LocalTeamUsageRequest, type RunContextCounts } from '../../shared/usage';
import { languageLocale } from '../language';
import { includeTokens, type TokenTotals } from '../token-usage';
import { displayTokens } from './activity-language';
import { startPreviewText } from './card-start-language';
import { useTeamRunText, type TeamRunText } from './team-run-phrases-language';
import './local-team-usage.css';

type Props = LocalTeamUsageRequest & {
  /** Shows nothing until this device has a run. */ quiet?: boolean;
  cardTitles?: ReadonlyMap<string, string>;
  refreshKey?: string | number;
  onCodexReceipt?: (runId: string | null) => void;
};

function contextDetails(t: TeamRunText, counts: RunContextCounts) {
  const number = (value: number) => value.toLocaleString(languageLocale(t.language));
  if (counts.promptCharacters !== undefined)
    return t('Korrekturauftrag · {0} {1|Zeichen|Zeichen} insgesamt', number(counts.promptCharacters), counts.promptCharacters);
  return [
    t('Zusatzkontext beim Start · {0} {1|Zeichen|Zeichen}', number(counts.addedCharacters), counts.addedCharacters),
    counts.sourceCount !== undefined && t('{0} {0|Beitrag|Beiträge}', counts.sourceCount),
    counts.omittedSources && t('{0} {0|Beitrag|Beiträge} ausgelassen', counts.omittedSources),
    counts.omittedCharacters && t('{0} {1|Zeichen|Zeichen} weniger im Nachrichtentext', number(counts.omittedCharacters), counts.omittedCharacters),
  ].filter(Boolean).join(' · ');
}

function summarize(page: LocalTeamUsagePage) {
  const cards = new Map<string, { runs: number; tokens?: TokenTotals }>();
  let total: TokenTotals | undefined;
  for (const run of page.runs) {
    total = includeTokens(total, run.tokens);
    const card = cards.get(run.cardId) ?? { runs: 0 };
    card.runs++;
    card.tokens = includeTokens(card.tokens, run.tokens);
    cards.set(run.cardId, card);
  }
  return { cards: Array.from(cards), total };
}

function TeamUsageRows({ page, cardTitles, cardId, runId }: Props & { page: LocalTeamUsagePage }) {
  const t = useTeamRunText();
  const [visible, setVisible] = useState(8);
  const { cards, total } = useMemo(() => summarize(page), [page]);
  if (!page.runs.length) return <span>{runId ? t('Kein lokaler Beleg für diesen Lauf.') : t('Noch keine lokalen Laufbelege.')}</span>;
  const { context, startPackage: given } = runId ? page.runs[0]! : {};
  const counts = context && (!given || context.addedCharacters > 0 || context.promptCharacters !== undefined) ? context : null;
  return <>
    {page.truncated && <span role="status">{t('Die Auswertung umfasst die neuesten 10.000 lokalen Läufe.')}</span>}
    <span>{displayTokens(total, page.runs.length, t.language)}</span>
    {!runId && <small>{t('{0} von {1} mit Verbrauchsdaten. Cache ist Teil der Eingabe.', total?.measuredRuns ?? 0, page.runs.length)}</small>}
    {given && <small>{startPreviewText.given(t.language)}: {startPreviewText.receipt(t.language, given)}</small>}
    {counts && <small>{contextDetails(t, counts)}</small>}
    {!cardId && <details>
      <summary>{t('Nach Karte aufschlüsseln ({0})', cards.length)}</summary>
      <dl>{cards.slice(0, visible).map(([id, card]) => <div key={id}>
        <dt>{cardTitles?.get(id) || t('Karte #{0}', id.slice(0, 8))}</dt>
        <dd>{displayTokens(card.tokens, card.runs, t.language)}</dd>
      </div>)}</dl>
      {visible < cards.length && <button type="button" className="text-button" onClick={() => setVisible(n => n + 40)}>
        {t('Weitere Karten anzeigen')}
      </button>}
    </details>}
  </>;
}

function LocalTeamUsageQuery(props: Props) {
  const t = useTeamRunText();
  const { workspaceId, projectId, expectedMemberId, cardId, runId, onCodexReceipt, quiet } = props;
  const [page, setPage] = useState<LocalTeamUsagePage | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // A record without a program is older. Only Codex left tokens then. A local start or a prompt length alone proves no provider.
  useLayoutEffect(() => {
    const tokens = page?.runs[0]?.tokens;
    if ((page?.runs[0]?.launch?.provider ?? 'codex') !== 'codex') return;
    if (!onCodexReceipt || !cardId || !runId || !tokens ||
      !codexTokenUsage(tokens.inputTokens, tokens.cachedInputTokens, tokens.outputTokens)) return;
    onCodexReceipt(runId);
    return () => onCodexReceipt(null);
  }, [page, cardId, runId, onCodexReceipt]);
  // The local close receipt can arrive before a board refresh or while its terminal report is offline.
  useEffect(() => {
    let timer: number | undefined;
    const unsubscribe = window.studio.onTeamMemberWorkerEvent?.(event => {
      if (event.type !== 'state' || event.actorId !== expectedMemberId || event.workspaceId !== workspaceId
        || event.projectId !== projectId || cardId && event.cardId !== cardId || runId && event.runId !== runId) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setAttempt(n => n + 1), 120);
    });
    return () => { window.clearTimeout(timer); unsubscribe?.(); };
  }, [workspaceId, projectId, expectedMemberId, cardId, runId]);
  useEffect(() => {
    let active = true;
    setFailed(false);
    void Promise.resolve().then(() => window.studio.localTeamUsage({ workspaceId, projectId, expectedMemberId, cardId, runId }))
      .then(result => {
        if (!active) return;
        if (runId && (result.truncated || result.runs.length > 1 ||
          result.runs.some(run => run.runId !== runId || run.cardId !== cardId))) throw Error();
        setPage(result);
      })
      .catch(() => { if (active) { setFailed(true); setPage(null); } });
    return () => { active = false; };
  }, [workspaceId, projectId, expectedMemberId, cardId, runId, attempt]);
  if (quiet && !failed && !page?.runs.length) return null;
  return <section className="local-team-usage" aria-label={t('Lokaler Tokenverbrauch')}>
    <strong>{runId ? t('Verbrauch dieses Laufs') : cardId ? t('Verbrauch dieser Karte') : t('Projektverbrauch')} · {t('nur eigene Läufe auf diesem Gerät')}</strong>
    {failed ? <span role="status">{t('Lokale Daten nicht verfügbar.')} <button type="button" className="secondary-button small"
      onClick={() => setAttempt(n => n + 1)}>{t('Erneut laden')}</button></span>
      : page ? <TeamUsageRows {...props} page={page} /> : <span role="status">{t('Laufbelege werden geladen…')}</span>}
  </section>;
}

/** Reset synchronously when switching accounts, projects, cards or runs, before a stale request can resolve. */
export function LocalTeamUsage(props: Props) {
  const { workspaceId, projectId, expectedMemberId, cardId, runId, refreshKey } = props;
  return <LocalTeamUsageQuery key={JSON.stringify([workspaceId, projectId, expectedMemberId, cardId, runId, refreshKey])} {...props} />;
}
