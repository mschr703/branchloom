import { useEffect, useState } from 'react';
import type { LanguagePreference } from '../language';
import { cardTrashText } from './card-trash-language';

/** Give an explanation before submitting. SQLite checks the project again when linking it. */
export function useTrashShareIssue(projectId: string | undefined, language: LanguagePreference) {
  const [check, setCheck] = useState<{ id: string; count: number | null }>();
  const available = !!projectId && typeof window !== 'undefined' && !!window.studio?.localCardTrashCount;
  useEffect(() => {
    if (!available || !projectId) { setCheck(undefined); return; }
    let active = true;
    void window.studio.localCardTrashCount(projectId).then(count => { if (active) setCheck({ id: projectId, count }); })
      .catch(() => { if (active) setCheck({ id: projectId, count: null }); });
    return () => { active = false; };
  }, [available, projectId]);
  if (!available) return '';
  const t = cardTrashText[language];
  if (!check || check.id !== projectId) return t.checking;
  if (check.count === null) return t.failed;
  return check.count ? t.sharing : '';
}
