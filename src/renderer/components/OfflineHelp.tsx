import { useEffect, useState } from 'react';
import { boardLabels } from '../board-language';
import { isConnectionLost } from '../failure-text';
import type { LanguagePreference } from '../language';

/** Says that the connection is gone, what to check for this kind of team server, and whether older data is still shown. */
export function OfflineHelp({ workspaceId, memberId, reason, showsEarlier, language }: {
  language: LanguagePreference;
  workspaceId: string; memberId: string | null; reason: string; showsEarlier: boolean;
}) {
  const t = boardLabels(language);
  const [hint, setHint] = useState('');
  // An error from the server came over a working connection. There is nothing to check on this side.
  const check = isConnectionLost(reason);
  useEffect(() => {
    let active = true;
    setHint('');
    if (!check) return;
    void Promise.resolve().then(() => window.studio.teamConnections?.()).then(rows => {
      if (!active || !rows) return;
      const url = rows.find(row => row.workspaceId === workspaceId && (!memberId || row.memberId === memberId))?.coordinatorUrl;
      if (!url) return;
      // The connection store only accepts HTTP on loopback or a validated Tailscale address.
      if (url.startsWith('http://100.')) setHint(t('tailscale'));
      else if (url.startsWith('http://127.0.0.1:')) setHint(t('checkLocal'));
      else if (url.startsWith('https://') && url.endsWith('/cloud')) setHint(t('checkCloud'));
      else setHint(t('checkServer'));
    }).catch(() => { /* Keep the retry message if the saved connection is unavailable. */ });
    return () => { active = false; };
  }, [workspaceId, memberId, language, check]);
  return <>{t('disconnected')} {hint} {t('retrying')} {showsEarlier && t('lastConfirmed')}</>;
}
