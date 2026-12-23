import { useState } from 'react';
import type { BrowserSpaceState, EarlierBrowserInput } from '../../shared/browser-space';
import { useUiLanguage } from '../ui-language';
import { browserSpaceCopy } from './browser-space-language';

/** Tabs and logins that no project owns. Only the person can say where they belong or that they may go. */
export function EarlierBrowserTabs({ space, empty, onDecide }: { space: BrowserSpaceState; empty: boolean; onDecide: (input: EarlierBrowserInput) => Promise<void> }) {
  const t = browserSpaceCopy(useUiLanguage()), { earlier } = space;
  const [confirming, setConfirming] = useState(false), [busy, setBusy] = useState(false);
  if (!earlier) return null;
  const decide = async (input: EarlierBrowserInput) => { setBusy(true); try { await onDecide(input); } finally { setBusy(false); setConfirming(false); } };
  const action = (key: 'show' | 'assign' | 'release' | 'back', input: EarlierBrowserInput) =>
    <button type="button" className="secondary-button small" disabled={busy} onClick={() => void decide(input)}>{t(key)}</button>;
  if (earlier.assigned) return <details className="browser-earlier"><summary>{t('assigned')}</summary><div className="browser-earlier-actions">{action('release', { action: 'release' })}</div></details>;
  const choices = confirming ? <div className="browser-earlier-actions" role="group" aria-label={t('confirm')}><strong>{t('confirm')}</strong>
    <button type="button" className="danger-button small" disabled={busy} onClick={() => void decide({ action: 'clear', confirmed: true })}>{t('confirmRemove')}</button>
    <button type="button" className="secondary-button small" autoFocus disabled={busy} onClick={() => setConfirming(false)}>{t('cancel')}</button></div>
    : <div className="browser-earlier-actions">{space.showsEarlier ? action('back', { action: 'leave' }) : action('show', { action: 'show' })}
      {earlier.assignable && action('assign', { action: 'assign' })}
      <button type="button" className="text-button" disabled={busy} onClick={() => setConfirming(true)}>{t('remove')}</button></div>;
  if (space.showsEarlier) return <div className="browser-earlier shown"><p role="status">{t('showing')}</p>{choices}</div>;
  return <details className="browser-earlier" open={empty}><summary>{t('title', earlier.tabs)}</summary>
    <p>{t('hint')} {t(earlier.assignable ? 'assignHint' : 'notAssignable')}</p>{choices}</details>;
}
