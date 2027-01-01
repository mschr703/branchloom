import { useEffect, useRef, useState } from 'react';
import type { GitSetupProblem, ProjectGitLocation, ProjectGitSetupCall } from '../../shared/project-git-setup';
import type { LanguagePreference } from '../language';
import { projectProfileUpdates } from '../project-profile-events';
import { setupPhrases } from './project-git-setup-language';
import './project-git-setup.css';

const problems = {
  busy: 'Beende laufende Arbeiten und prüfe offene Kartenordner, bevor du Git änderst.',
  inUse: 'Dieser Ordner gehört schon zu einem anderen Projekt.',
  notRepo: 'Wähle einen Ordner in einem bestehenden Git-Repository.',
  nested: 'Hier liegen weitere Git-Ordner. Wähle das passende Repository aus.',
  changed: 'Die Vorschau ist nicht mehr aktuell. Prüfe den Ordner erneut.',
  tooLarge: 'Der Ordner ist zu groß für die Vorschau. Richte Git separat ein und prüfe den Ordner erneut.',
  access: 'Prüfe die Lese- und Schreibrechte des Ordners.',
  team: 'Teamprojekte verwalten ihre Ordner im Team.',
  fullAccess: 'Der volle Zugriff würde auch im neuen Ordner gelten. Wähle in den Projekteinstellungen unter „Codex in Workflows“ zuerst „Projektmodus“.',
  autoStart: 'Agenten würden auch im neuen Ordner automatisch starten. Schalte zuerst den automatischen Start in den Spalten aus.',
  autoQueue: 'Die Warteschlange könnte im neuen Ordner selbst weiterlaufen. Schalte zuerst das automatische Fortsetzen aus.',
  autoIntegrate: 'Schalte vor dem Ordnerwechsel die automatische Übernahme von Änderungen im Projekt und in der Warteschlange aus.',
  cardTests: 'Der Test könnte Code aus dem neuen Ordner ausführen. Schalte unter „Test nach der Arbeit“ den automatischen Test aus.',
  cardPreview: 'Die Vorschau könnte Code aus dem neuen Ordner starten. Schalte in der Designprüfung den Seitenaufruf in drei Fenstergrößen aus.',
  queuePreview: 'Schalte vor dem Ordnerwechsel die automatische Browserprüfung in der Warteschlange aus.',
  queueTests: 'Schalte in der Warteschlange die automatischen Tests aus. Gib sie im neuen Ordner erst nach Prüfung des Testbefehls wieder frei.',
  queueSteps: 'Nimm in der Warteschlange die Vorabfreigabe der Agentenschritte zurück, bevor du den Ordner wechselst.',
} as const satisfies Record<GitSetupProblem, keyof typeof setupPhrases.book>;

interface Props {
  projectId: string;
  language: LanguagePreference;
  disabled?: boolean;
  onRead?: (view: ProjectGitLocation) => void;
  onChanged?: () => void;
  onSaving?: (saving: boolean) => void;
  /** In a workflow or card draft, never offer to move the project to a different folder. */
  currentOnly?: boolean | 'studio';
}

export function ProjectGitSetup({ projectId, language, disabled, onRead, onChanged, onSaving, currentOnly }: Props) {
  const t = setupPhrases.speak(language);
  const [location, setLocation] = useState<ProjectGitLocation>();
  const [problem, setProblem] = useState<GitSetupProblem>();
  const [busy, setBusy] = useState<ProjectGitSetupCall['action']>();
  const [saved, setSaved] = useState<'create' | 'connect' | 'restore'>();
  const request = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const prepare = useRef<HTMLButtonElement>(null);
  const returnToPrepare = useRef(false);
  const preview = location?.preview;
  const blocked = !!busy || disabled;

  async function run(action: ProjectGitSetupCall['action'], cancel = false) {
    if (currentOnly && (action === 'choose' || action === 'restore' || action === 'apply' && preview?.kind !== 'create')) return;
    if (action === 'apply') {
      if (!preview || !location) return;
      const question = preview.kind !== 'create' ? t('Für dieses Projekt zu „{0}“ wechseln?', preview.path)
        : preview.emptyBranch ? t('In „{0}“ den ersten leeren Stand auf „{1}“ lokal speichern?', location.path, preview.emptyBranch)
        : t('In „{0}“ Git einrichten und den ersten Stand lokal speichern?', location.path);
      if (!window.confirm(question)) return;
    }
    const turn = ++request.current;
    setBusy(action); setProblem(undefined); setSaved(undefined);
    if (action === 'apply') onSaving?.(true);
    try {
      const result = await window.studio.projectGitSetup(action === 'apply' ? { action, projectId, token: preview!.token }
        : currentOnly && action === 'read' ? { action: 'inspect', projectId, ...(cancel && preview && { discardPreview: preview.token }) }
        : { action, projectId });
      if (turn !== request.current) return;
      if ('problem' in result) {
        setProblem(result.problem);
        if (result.problem === 'changed') setLocation(undefined);
        else if (preview) setLocation({ ...location!, preview: undefined });
        return;
      }
      returnToPrepare.current = cancel && preview?.kind === 'create';
      setLocation(result);
      if (action === 'apply' || action === 'read') onRead?.(result);
      if (action === 'apply') {
        setSaved(preview!.kind);
        onChanged?.();
        projectProfileUpdates.dispatchEvent(new Event('saved'));
      }
    } catch {
      if (turn === request.current) { setProblem('access'); setLocation(undefined); }
    }
    finally {
      if (turn === request.current) setBusy(undefined);
      if (action === 'apply') onSaving?.(false);
    }
  }

  useEffect(() => {
    setLocation(undefined);
    void run('read');
    return () => { request.current++; };
  }, [projectId]);

  useEffect(() => {
    if (returnToPrepare.current && !busy) {
      returnToPrepare.current = false;
      (prepare.current ?? heading.current)?.focus();
      return;
    }
    if (busy || !preview && !saved && !problem) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: 'start' });
  }, [preview, saved, problem, busy]);

  if (location?.status === 'team' || currentOnly === 'studio' && location?.status === 'connected') return null;
  const files = (label: string, names: string[]) => names.length > 0 && <details open={names.length <= 5}>
    <summary>{label}</summary><ul>{names.map(name => <li key={name}><bdi>{name}</bdi></li>)}</ul>
  </details>;
  const path = (label: string, value: string) => <p>{label} <bdi>{value}</bdi></p>;
  return <section className="project-git-setup" aria-busy={!!busy} data-preview={preview?.kind}>
    <h3 ref={heading} tabIndex={-1}>{location?.missingCommit || currentOnly === true && problem ? t('Arbeitskopien vorbereiten') : location?.status === 'connected' ? t('Git-Repository gefunden') : t('Git einrichten')}</h3>
    {location && path(t('Projektordner'), location.path)}
    {location?.root && location.path !== location.root && path(t('Repository'), location.root)}
    {saved && <p role="status">{saved === 'create' ? t('Der erste Stand ist lokal gespeichert.') : t('Der Projektordner wurde gewechselt.')}</p>}
    {preview ? <>
      {preview.kind === 'create' ? <>
        <strong>{preview.emptyBranch ? t('Erster Stand auf „{0}“', preview.emptyBranch) : t('Vorschau für den ersten Commit auf main')}</strong>
        {preview.included.length ? files(t('Im ersten Commit ({0})', preview.included.length), preview.included) : <p>{t('Der erste Commit bleibt leer.')}</p>}
        {files(t('Ausgeschlossen ({0})', preview.excluded.length), preview.excluded)}
        {preview.excluded.length > 0 && <p>{t('Neben den Regeln aus .gitignore gelten lokale Ausschlüsse, etwa für erkannte Zugangsdaten und Dateien über 5 MiB.')}</p>}
        <p>{preview.included.length ? t('Bitte prüfe die Liste auf private Dateien. Git speichert den Verlauf nur in .git. Deine Dateien bleiben unverändert.')
          : t('Git speichert den Verlauf nur im Ordner .git. Deine Dateien bleiben unverändert.')}</p>
        {!preview.emptyBranch && <p>{t('Wenn du Git später nicht mehr brauchst, kannst du .git mit dem Verlauf aus dem Projektordner verschieben.')}</p>}
      </> : <>
        {path(t('Neuer Projektordner'), preview.path)}
        {preview.root && preview.root !== preview.path && path(t('Repository'), preview.root)}
        <p>{t('Board, Karten und Projekteinstellungen bleiben erhalten. Branchloom verschiebt keine Dateien.')} {location?.status !== 'unavailable' && t('Unter Git kannst du zum vorigen Ordner zurückwechseln.')}</p>
      </>}
      <p>{t('Es wird nichts hochgeladen.')}</p>
      <div>
        <button type="button" className="primary-button" disabled={blocked} onClick={() => void run('apply')}>{preview.kind === 'create' ? t('Ersten Stand speichern') : t('Projektordner wechseln')}</button>
        <button type="button" className="text-button" disabled={blocked} onClick={() => void run('read', true)}>{t('Abbrechen')}</button>
      </div>
    </> : location && <>
      {location.status === 'plain' && currentOnly !== 'studio' && <p>{t(currentOnly ? 'Arbeitskopien brauchen einen ersten gemeinsamen Stand. Prüfe vor dem Speichern die Dateien.'
        : 'Dieser Ordner hat noch kein Git. Ideen kannst du auch ohne Git sammeln.')}</p>}
      {location.missingCommit && <p>{t(location.emptyBranch
        ? 'Der Ordner ist leer. Für getrennte Arbeitskopien brauchen die Agenten einen ersten gemeinsamen Stand.'
        : 'In diesem Git-Projekt fehlt der erste Commit. Speichere ihn im Projektordner und prüfe dann erneut.')}</p>}
      {location.status === 'noGit' && <p>{t('Installiere Git auf diesem Gerät und starte Branchloom neu.')}</p>}
      {location.status === 'unavailable' && <p>{t('Prüfe, ob du den Ordner öffnen kannst und Zugriff auf Git hast.')}</p>}
      <div>
        {!currentOnly && location.status !== 'noGit' && <button type="button" className="secondary-button" disabled={blocked} onClick={() => void run('choose')}>
          {location.status === 'connected' ? t('Anderes Repository auswählen') : t('Vorhandenes Repository auswählen')}</button>}
        {location.emptyBranch && <button ref={prepare} type="button" className="secondary-button" disabled={blocked}
          onClick={() => void run('previewEmpty')}>{t('Ersten Stand vorbereiten')}</button>}
        {location.status === 'plain' && <button ref={prepare} type="button" className="secondary-button" disabled={blocked} onClick={() => void run('preview')}>{t('Git hier einrichten')}</button>}
        {!currentOnly && location.previous && <button type="button" className="text-button" disabled={blocked} onClick={() => void run('restore')}>{t('Zum vorigen Ordner zurück')}</button>}
      </div>
    </>}
    {busy && <p role="status">{busy === 'apply' ? t('Änderung wird gespeichert …') : t('Ordner wird geprüft …')}</p>}
    {problem && <p role="alert">{t(problems[problem])}</p>}
    {(problem || location?.status === 'unavailable' || location?.status === 'noGit' || currentOnly && !preview && (location?.missingCommit || location?.status === 'plain')) && <div>
      <button type="button" className="text-button" disabled={blocked} onClick={() => void run('read')}>{t('Noch einmal prüfen')}</button>
    </div>}
  </section>;
}
