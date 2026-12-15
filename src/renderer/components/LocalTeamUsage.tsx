import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { codexTokenUsage, type LocalTeamUsagePage, type LocalTeamUsageRequest, type RunContextCounts } from '../../shared/usage';
import { includeTokens, tokenDetails, type TokenTotals } from '../token-usage';
import './local-team-usage.css';

type Props = LocalTeamUsageRequest & {
  cardTitles?: ReadonlyMap<string, string>;
  refreshKey?: string | number;
  onCodexReceipt?: (runId: string | null) => void;
};

function contextDetails(counts: RunContextCounts) {
  if (counts.promptCharacters !== undefined) return `Korrekturauftrag · ${counts.promptCharacters.toLocaleString('de-DE')} Zeichen insgesamt`;
  const posts = (n: number) => n === 1 ? '1 Beitrag' : `${n} Beiträge`;
  const sources = counts.sourceCount === undefined ? '' : ` · ${posts(counts.sourceCount)}`;
  const omittedSources = counts.omittedSources ? ` · ${posts(counts.omittedSources)} ausgelassen` : '';
  const omittedText = counts.omittedCharacters ? ` · ${counts.omittedCharacters.toLocaleString('de-DE')} Zeichen weniger im Nachrichtentext` : '';
  return `Zusatzkontext beim Start · ${counts.addedCharacters.toLocaleString('de-DE')} Zeichen${sources}${omittedSources}${omittedText}`;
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
  const [visible, setVisible] = useState(8);
  const { cards, total } = useMemo(() => summarize(page), [page]);
  if (!page.runs.length) return <span>{runId ? 'Kein lokaler Beleg für diesen Lauf.' : 'Noch keine lokalen Laufbelege.'}</span>;
  const counts = runId && page.runs[0]?.context;
  return <>
    {page.truncated && <span role="status">Die Auswertung umfasst die neuesten 10.000 lokalen Läufe.</span>}
    <span>{tokenDetails(total, page.runs.length)}</span>
    {!runId && <small>{total?.measuredRuns ?? 0} von {page.runs.length} mit Codex-Verbrauchsdaten. Cache ist Teil der Eingabe.</small>}
    {counts && <small>{contextDetails(counts)}</small>}
    {!cardId && <details>
      <summary>Nach Karte aufschlüsseln ({cards.length})</summary>
      <dl>{cards.slice(0, visible).map(([id, card]) => <div key={id}>
        <dt>{cardTitles?.get(id) || `Karte #${id.slice(0, 8)}`}</dt>
        <dd>{tokenDetails(card.tokens, card.runs)}</dd>
      </div>)}</dl>
      {visible < cards.length && <button type="button" className="text-button" onClick={() => setVisible(n => n + 40)}>
        Weitere Karten anzeigen
      </button>}
    </details>}
  </>;
}

function LocalTeamUsageQuery(props: Props) {
  const { workspaceId, projectId, expectedMemberId, cardId, runId, onCodexReceipt } = props;
  const [page, setPage] = useState<LocalTeamUsagePage | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Only the Codex decoder records tokens. A local start or a prompt length alone proves no provider.
  useLayoutEffect(() => {
    const tokens = page?.runs[0]?.tokens;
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
  return <section className="local-team-usage" aria-label="Lokaler Tokenverbrauch">
    <strong>{runId ? 'Verbrauch dieses Laufs' : cardId ? 'Verbrauch dieser Karte' : 'Projektverbrauch'} · nur eigene Läufe auf diesem Gerät</strong>
    {failed ? <span role="status">Lokale Daten nicht verfügbar. <button type="button" className="secondary-button small"
      onClick={() => setAttempt(n => n + 1)}>Erneut laden</button></span>
      : page ? <TeamUsageRows {...props} page={page} /> : <span role="status">Laufbelege werden geladen…</span>}
  </section>;
}

/** Reset synchronously when switching accounts, projects, cards or runs, before a stale request can resolve. */
export function LocalTeamUsage(props: Props) {
  const { workspaceId, projectId, expectedMemberId, cardId, runId, refreshKey } = props;
  return <LocalTeamUsageQuery key={JSON.stringify([workspaceId, projectId, expectedMemberId, cardId, runId, refreshKey])} {...props} />;
}
