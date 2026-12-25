import { useMemo, useRef, useState } from 'react';
import type { CardDiffPreview } from '../../shared/diff-review';
import type { RunDiffPreview } from '../../shared/run-results';
import type { LanguagePreference } from '../language';
import { useAdoption } from '../use-adoption';
import { AdoptionBar } from './AdoptionBar';
import { DiffComparison, ReviewDiffPanel } from './ReviewDiffPanel';
import { countText, resultReviewText } from './result-review-language';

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

/** The same steps as on the card, without leaving the result. The person asked for it already, so Git is checked once everything is on screen. */
export function ResultAdoption({ projectId, cardId, language, showCode, onAdopted, onCancel, onCard, onDraft }: {
  projectId: string; cardId: string; language: LanguagePreference; onAdopted: () => void; onCancel: () => void;
  /** Whoever does not read code gets it folded, right under the question. */
  showCode: boolean;
  /** The agent of the card is only there. The text waits in its prompt and nothing is sent. */
  onCard?: () => void; onDraft?: (text: string) => void;
}) {
  const [shown, setShown] = useState<CardDiffPreview | null>();
  const [round, setRound] = useState(0);
  const [code, setCode] = useState(showCode);
  const diff = useRef<{ showAll: () => void }>(null);
  const adoption = useAdoption({ projectId, cardId, shown, startAtOnce: true, reread: () => setRound(value => value + 1), onAdopted });
  return <div className="result-adoption">
    <AdoptionBar adoption={adoption} language={language} branch={shown?.targetBranch ?? null} onShowAll={() => { setCode(true); diff.current?.showAll(); }}
      onCard={onCard} onDraft={onDraft} onCancel={onCancel} />
    {adoption.step.kind !== 'done' && !adoption.mergeDiff && <details className="result-code" open={code || shown === null}
      onToggle={event => setCode(event.currentTarget.open)}>
      <summary>{resultReviewText(language)('code')}{shown && <span>{countText('files', shown.files.length, language)}</span>}</summary>
      <ReviewDiffPanel ref={diff} key={round} cardId={cardId} projectId={projectId} onShown={setShown} />
    </details>}
  </div>;
}
