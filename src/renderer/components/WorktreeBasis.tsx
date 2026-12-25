import { useEffect, useRef, useState } from 'react';
import type { BasisOutcome, CardBasis, CardBasisPreview, CardBasisTarget } from '../../shared/worktree-basis';
import { useUiLanguage } from '../ui-language';
import { basisCopy } from '../worktree-basis-language';

function Commit({ value }: { value: string }) {
  return <code title={value}>{value.slice(0, 10)}</code>;
}

function Counts({ basis }: { basis: CardBasis }) {
  const t = basisCopy[useUiLanguage()];
  return <span>{t.paths} {basis.changedCount} · {t.relevant} {basis.relevantCount}</span>;
}

export function BasisDetails({ preview, busy, onConfirm }: {
  preview: CardBasisPreview; busy: boolean; onConfirm(): void;
}) {
  const t = basisCopy[useUiLanguage()];
  return <div className="stacked-form worktree-basis">
    <p className="section-copy">{t.launch} {preview.launchHead ? <Commit value={preview.launchHead} /> : t.missing}
      {' · '}{t.source} <Commit value={preview.sourceHead} />{' · '}{t.project} <Commit value={preview.projectHead} />
      {preview.relation === 'diverged' && <> · {t.common} <Commit value={preview.commonHead} /></>}</p>
    <p className="section-copy">{t[preview.relation]}</p>
    {preview.comparedFrom !== preview.projectHead && <details>
      <summary>{t.since} <Commit value={preview.comparedFrom} /> · <Counts basis={preview} /></summary>
      {preview.changes.map(change => <p className="section-copy" key={change.path}>
        <code>{change.path}</code>{change.source && <> · {t[change.source]}</>}
        {change.reference && change.reference !== change.path && <> <code>{change.reference}</code></>}
      </p>)}
      {preview.changedCount > preview.changes.length && <small>+{preview.changedCount - preview.changes.length}</small>}
    </details>}
    {preview.relation === 'behind' && preview.blockedBy && <p className="inline-note">{t[preview.blockedBy]}</p>}
    {preview.relation === 'behind' && !preview.blockedBy && preview.confirmation && <>
      <p className="section-copy">{t.confirm}</p>
      <button type="button" className="secondary-button" disabled={busy} onClick={onConfirm}>
        {t.advance} → <Commit value={preview.projectHead} />
      </button>
    </>}
  </div>;
}

export function WorktreeBasis({ projectId, cardId, onAdvanced }: CardBasisTarget & { onAdvanced(): void }) {
  const t = basisCopy[useUiLanguage()];
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<CardBasisPreview | null>();
  const [message, setMessage] = useState<BasisOutcome | 'manual'>();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  async function check() {
    setBusy(true);
    setPreview(undefined);
    setMessage(undefined);
    try { setPreview(await window.studio.reviewCardBasis({ projectId, cardId })); }
    catch { setMessage('manual'); }
    finally { setBusy(false); }
  }
  async function advance() {
    if (!preview?.confirmation || busy) return;
    setBusy(true);
    setPreview(undefined);
    try {
      const outcome = await window.studio.advanceCardBasis({ projectId, cardId, confirmation: preview.confirmation, confirmed: true });
      setMessage(outcome);
      if (active.current && outcome !== 'changed' && outcome !== 'linked') onAdvanced();
    } catch { setMessage('inspect'); if (active.current) onAdvanced(); }
    finally { setBusy(false); }
  }
  return <div>
    <button className="text-button" type="button" disabled={busy} onClick={() => void check()}>{busy ? t.checking : t.check}</button>
    {preview && <BasisDetails preview={preview} busy={busy} onConfirm={() => void advance()} />}
    {preview === null && <p role="status" className="section-copy">{t.noTree}</p>}
    {message && <p role="status" className="inline-note">{t[message]}</p>}
  </div>;
}
