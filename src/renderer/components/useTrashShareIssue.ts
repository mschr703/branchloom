import { useEffect, useState } from 'react';
import type { LanguagePreference } from '../language';
import { referenceText } from './card-reference-language';
import { cardTrashText } from './card-trash-language';

/** Give an explanation before submitting. SQLite checks the project again when linking it. */
export function useTrashShareIssue(projectId: string | undefined, language: LanguagePreference) {
  const [check, setCheck] = useState<{ id: string; count: number | null; references?: number }>();
  const available = !!projectId && typeof window !== 'undefined' && !!window.studio?.localCardTrashCount;
  useEffect(() => {
    if (!available || !projectId) { setCheck(undefined); return; }
    let active = true;
    void Promise.all([window.studio.localCardTrashCount(projectId),
      window.studio.localCardReferences?.({ action: 'list', projectId })])
      .then(([count, result]) => { if (active) setCheck({ id: projectId, count, references: result?.items.length }); })
      .catch(() => { if (active) setCheck({ id: projectId, count: null }); });
    return () => { active = false; };
  }, [available, projectId]);
  if (!available) return '';
  const t = cardTrashText[language];
  if (!check || check.id !== projectId) return t.checking;
  if (check.count === null) return t.failed;
  return check.count ? t.sharing : check.references ? referenceText(language)('sharing') : '';
}
