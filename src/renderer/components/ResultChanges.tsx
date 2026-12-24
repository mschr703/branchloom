import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, GitMerge } from 'lucide-react';
import type { CardDiffPreview } from '../../shared/diff-review';
import type { IntegrationItem } from '../../shared/integration-queue';
import type { RunDiffPreview } from '../../shared/run-results';
import type { LanguagePreference } from '../language';
import { useCheckText } from './check-phrases-language';
import { DiffComparison, ReviewDiffPanel } from './ReviewDiffPanel';
import { resultReviewText } from './result-review-language';

/** What was committed during one run, also after its card was adopted or its folder is gone. */
export function RunChanges({ projectId, sessionId, language }: { projectId: string; sessionId: string; language: LanguagePreference }) {
  const t = resultReviewText(language);
  const [gone, setGone] = useState(false);
  const source = useMemo(() => ({
    read: async ({ ignoreWhitespace }: { ignoreWhitespace: boolean }) => {
      const preview = await window.studio.previewRunDiff({ projectId, sessionId, ignoreWhitespace });
      setGone(!preview);
      return preview;
    },
    expand: ({ ignoreWhitespace, fingerprint, paths }: { ignoreWhitespace: boolean; fingerprint: string; paths: string[] }) =>
      window.studio.expandRunDiff({ projectId, sessionId, ignoreWhitespace, fingerprint, paths }),
  }), [projectId, sessionId]);
  if (gone) return <p role="status">{t('noDiff')}</p>;
  return <DiffComparison title={t('runChange')} hint="" source={source} scopes={[['base', t('runChange')]]}
    describe={({ from, head, open, mixed }: RunDiffPreview) => ({
      summary: t('runRange', from?.slice(0, 8) ?? '–', head.commit.slice(0, 8)),
      warning: [mixed && t('mixed'), open && t('openFiles')].filter(Boolean).join(' ') || null,
      empty: t('noFiles'),
    })} />;
}

type Step = { kind: 'look' | 'moved' | 'checking' | 'testing' | 'adopting' } | { kind: 'test'; script: string; failed: boolean }
  | { kind: 'confirm' | 'done'; branch: string } | { kind: 'stuck'; reason: unknown };

/** The same steps as on the card, in one place: look, let Git check it, confirm once more.
 * The main process verifies the card, the folder and both commits again right before it changes the branch. */
export function ResultAdoption({ projectId, cardId, language, onAdopted, onCancel, onCard }: {
  projectId: string; cardId: string; language: LanguagePreference; onAdopted: () => void; onCancel: () => void; onCard?: () => void;
}) {
  const t = resultReviewText(language), checks = useCheckText();
  const [shown, setShown] = useState<CardDiffPreview | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'look' });
  const [round, setRound] = useState(0);
  const alive = useRef(true);
  // Taken by this view alone. A card that was only looked at must not hold up the next one.
  const place = useRef(false), working = useRef(false);
  const release = () => {
    if (!place.current || alive.current || working.current) return;
    place.current = false;
    void window.studio.releaseIntegration(cardId).catch(() => undefined);
  };
  const bar = useRef<HTMLDivElement>(null);
  const done = useRef<HTMLParagraphElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; release(); }; }, []);
  // The decision follows the last answer, so the keyboard stays at it.
  useEffect(() => {
    if (step.kind === 'confirm' || step.kind === 'test') bar.current?.querySelector('button')?.focus({ preventScroll: true });
    if (step.kind === 'done') done.current?.focus();
  }, [step.kind]);
  const go = (next: Step) => { if (alive.current) setStep(next); };
  const complete = !!shown && shown.scope === 'base' && shown.files.every(file => !file.hidden);
  const busy = ['checking', 'testing', 'adopting'].includes(step.kind);

  async function evidence(item: IntegrationItem, failed = false) {
    const { configuredScript, test } = await window.studio.integrationEvidence(cardId);
    go(configuredScript && !(test?.current && test.state === 'passed') ? { kind: 'test', script: configuredScript, failed }
      : { kind: 'confirm', branch: item.targetBranch });
  }
  async function run(kind: 'checking' | 'testing' | 'adopting', work: () => Promise<void>) {
    if (busy) return;
    go({ kind });
    working.current = true;
    try { await work(); } catch (reason) { go({ kind: 'stuck', reason }); } finally { working.current = false; release(); }
  }
  const check = () => run('checking', async () => {
    const seen = shown!;
    const queue = await window.studio.integrationQueue(projectId);
    const listed = queue.find(item => item.cardId === cardId);
    // A result of another member and a prepared merge have their own review on the card.
    if (listed?.sourceKind === 'member-transfer') return go({ kind: 'stuck', reason: null });
    if (!listed || listed.state === 'integrated') {
      await window.studio.enqueueIntegration(cardId);
      place.current = true;
    }
    const item = await window.studio.prepareIntegration(cardId);
    if (item.state !== 'ready') return go({ kind: 'stuck', reason: item.reason });
    const merge = await window.studio.divergentIntegration(cardId);
    if (merge && merge.state !== 'integrated') return go({ kind: 'stuck', reason: merge.reason });
    if (item.sourceHead !== seen.sourceHead || item.targetHead !== seen.targetHead) {
      setRound(value => value + 1);
      return go({ kind: 'moved' });
    }
    await evidence(item);
  });
  const test = () => run('testing', async () => {
    const result = await window.studio.runIntegrationTest(cardId);
    const item = (await window.studio.integrationQueue(projectId)).find(row => row.cardId === cardId);
    if (!item || item.state !== 'ready') return go({ kind: 'stuck', reason: item?.reason ?? null });
    await evidence(item, result.state !== 'passed');
  });
  const adopt = (branch: string) => run('adopting', async () => {
    await window.studio.attestIntegrationReview({ cardId, confirm: true });
    const item = await window.studio.approveIntegration({ cardId, confirm: true });
    if (item.state !== 'integrated') return go({ kind: 'stuck', reason: item.reason });
    place.current = false;
    go({ kind: 'done', branch });
    if (alive.current) onAdopted();
  });

  if (step.kind === 'done') return <p className="result-adopted" role="status" ref={done} tabIndex={-1}><Check size={16} aria-hidden />{t('adopted', step.branch)}</p>;
  return <div className="result-adoption">
    <p className="result-adoption-hint">{t('adoptHint')}</p>
    <ReviewDiffPanel key={round} cardId={cardId} projectId={projectId} onShown={preview => {
      setShown(preview);
      // A new comparison takes back an answer that was given for the old one.
      if (preview?.sourceHead !== shown?.sourceHead || preview?.targetHead !== shown?.targetHead) {
        setStep(old => old.kind === 'confirm' || old.kind === 'test' ? { kind: 'look' } : old);
      }
    }} />
    <div className="result-adoption-bar" ref={bar} role="group" aria-label={t('adopt')}>
      {step.kind === 'confirm' ? <strong role="status">{t('confirm', step.branch)}</strong>
        : step.kind === 'moved' ? <span role="alert">{t('moved')}</span>
          : step.kind === 'test' ? <span role="status">{step.failed ? t('testFailed') : t('needsTest', step.script)}</span>
            : step.kind === 'stuck' ? <span role="alert">{step.reason ? checks.message(step.reason) : t('ownReview')}</span>
              : busy ? <span role="status">{t(step.kind as 'checking' | 'testing' | 'adopting')}</span> : null}
      <span className="result-adoption-buttons">
        {step.kind === 'confirm' ? <button type="button" className="primary-button" onClick={() => void adopt(step.branch)}>
          <GitMerge size={16} aria-hidden />{t('now')}</button>
          : step.kind === 'test' ? <button type="button" className="primary-button" onClick={() => void test()}>{t('test')}</button>
            : step.kind === 'stuck' && onCard ? <button type="button" className="primary-button" onClick={() => { place.current = false; onCard(); }}>{t('onCard')}</button>
              : <button type="button" className="primary-button" disabled={busy || !complete} onClick={() => void check()}>{t('prepare')}</button>}
        <button type="button" className="text-button" disabled={step.kind === 'adopting'} onClick={onCancel}>{t('cancel')}</button>
      </span>
    </div>
  </div>;
}
