import { useEffect } from 'react';
import { SquareTerminal } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { claudeCommandPhrases } from './claude-commands-language';
import { RobloxStudioSettings } from './RobloxStudio';
import { SettingChoice, SettingGroup, SettingSaved } from './SettingRows';
import { useClaudeCommands } from './use-claude-commands';

/** The choice of a project in its settings, and next to it the game these runs work in. */
export function ClaudeCommandSettings({ projectId, language }: { projectId: string; language: LanguagePreference }) {
  const t = claudeCommandPhrases.speak(language);
  const { current, busy, saved, error, choose } = useClaudeCommands(projectId);
  if (!current && !error) return null;
  return <><SettingGroup icon={SquareTerminal} title={t('Claude Code in automatischen Läufen')} className="claude-command-settings" action={<SettingSaved>{saved ? t('Gespeichert') : ''}</SettingSaved>}
    hint={current?.shared ? t('Gilt nur auf diesem Computer. Im Team schreiben auch andere die Aufträge.') : t('Gilt für Workflows, die Warteschlange und automatische Läufe auf Karten.')}>
    {current && <SettingChoice label={t('Zugriff')} value={current.allowed ? 'commands' : 'files'} disabled={busy}
      hint={current.allowed ? t('Testet seine Arbeit selbst. Push und Veröffentlichen bleiben gesperrt.') : t('Ändert nur Dateien und kann seine Arbeit nicht selbst testen.')}
      options={[['commands', t('Dateien und Befehle')], ['files', t('Nur Dateien')]]} onChange={value => void choose(value === 'commands')} />}
    {error && <p role="alert">{shownFailure(language, error)}</p>}
  </SettingGroup>
    {current && <RobloxStudioSettings projectId={projectId} language={language} allowed={current.allowed} />}</>;
}

/** The same choice right where an agent starts on a team card. `onChange` tells what counts now, because the task names it too. */
export function ClaudeCommandChoice({ projectId, language, disabled, onChange }: {
  projectId: string; language: LanguagePreference; disabled: boolean; onChange: (allowed: boolean) => void;
}) {
  const t = claudeCommandPhrases.speak(language);
  const { current, busy, error, choose } = useClaudeCommands(projectId);
  const allowed = current?.allowed ?? null;
  useEffect(() => { if (allowed !== null) onChange(allowed); }, [allowed]);
  if (!current && !error) return null;
  return <>
    {current && <label className="run-supplement-choice claude-command-choice">
      <input type="checkbox" checked={current.allowed} disabled={disabled || busy} onChange={event => void choose(event.currentTarget.checked)} />
      <span>{t('Claude Code darf auf diesem Computer Befehle ausführen, zum Beispiel Tests')}
        <small>{t('Gilt für alle Karten dieses Projekts, auch wenn andere sie schreiben. Push und Veröffentlichen bleiben gesperrt.')}</small></span>
    </label>}
    {error && <p className="inline-error" role="alert">{shownFailure(language, error)}</p>}
  </>;
}
