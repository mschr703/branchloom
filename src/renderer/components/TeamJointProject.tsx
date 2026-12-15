import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, Monitor, Smartphone } from 'lucide-react';
import type { JointProjectDiff, JointProjectFrame, JointProjectPreview } from '../../shared/team-joint-project';
import type { JointResult, JointScope } from '../../shared/team-joint-result';
import { jointMessage } from '../../shared/team-joint-messages';

type View = 'current' | 'base' | 'changes';
type Viewport = JointProjectPreview['viewport'];
type Navigate = (page?: string, viewport?: Viewport) => void;

/** Only explicit clicks request a capture. Keep the parent group's withdrawal polling active. */
export function useJointProject(scope: JointScope, result: JointResult, invalidate: (reason: unknown) => void) {
  const [project, setProject] = useState<JointProjectPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const ticket = useRef(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  function close() {
    ticket.current++;
    setProject(null); setLoading(false);
    restore.current = true;
  }
  useLayoutEffect(() => {
    if (!project && restore.current) { trigger.current?.focus(); restore.current = false; }
  }, [project, loading]);
  useLayoutEffect(() => {
    const hide = () => { if (document.hidden) close(); };
    document.addEventListener('visibilitychange', hide);
    return () => { ticket.current++; document.removeEventListener('visibilitychange', hide); };
  }, []);

  const load: Navigate = async (page, viewport = window.matchMedia?.('(max-width: 640px)').matches ? 'mobile' : 'desktop') => {
    if (loading) return;
    const generation = ++ticket.current;
    setLoading(true);
    try {
      const { fingerprint, commit, baseCommit } = result;
      const next = await window.studio.previewTeamJointProject({ ...scope, fingerprint, commit, confirmed: true,
        ...(page !== undefined ? { page } : {}), viewport });
      if (ticket.current !== generation) return;
      if (next.fingerprint !== fingerprint || next.commit !== commit || next.baseCommit !== baseCommit ||
        next.viewport !== viewport || (page !== undefined && next.page !== page)) throw Error(jointMessage.changed);
      setProject(next);
    } catch (reason) { if (ticket.current === generation) invalidate(reason); }
    finally { if (ticket.current === generation) setLoading(false); }
  };
  return { project, loading, trigger, load, close };
}

const changes = { added: 'Neu', deleted: 'Gelöscht', modified: 'Geändert', unknown: 'Basis fehlt' };
const sign = { removed: '−', added: '+', context: ' ', meta: ' ', hunk: ' ' };

function ProjectDiff({ files }: { files: JointProjectDiff[] }) {
  return <div className="joint-files joint-diff">{files.map((file, i) =>
    <details key={file.path} open={i === 0}>
      <summary><ChevronDown size={16} aria-hidden="true" /><span>{file.path}</span>
        <small>{changes[file.change]} · #{file.cardId.slice(0, 6)}</small></summary>
      {file.lines.length > 0 && <div className="joint-diff-text" role="region" aria-label={'Zeilenvergleich ' + file.path} tabIndex={0}>
        {file.lines.map((line, index) => <div data-kind={line.kind} key={index}>
          <span>{line.oldLine}</span><span>{line.newLine}</span><span>{sign[line.kind]}</span>
          <code>{line.text || ' '}</code>
        </div>)}
      </div>}
      {file.state === 'complete' && !file.lines.length && <p>Leere Datei</p>}
      {file.state === 'truncated' && <p>Gekürzte Ansicht. Den vollständigen Vergleich findest du im Git-Verlauf der Prüfkopie.</p>}
      {file.state === 'unavailable' && <p>Die vorige Fassung fehlt oder ist geschützt, binär oder zu groß. Prüfe sie lokal in Git.</p>}
      {file.state === 'legacy' && <p>Für diese ältere Kopie fehlen die Vergleichsdaten. Vergleiche die beiden Commits lokal in Git.</p>}
    </details>)}</div>;
}

const tips = {
  'script-shell': 'Ohne JavaScript ist kein Seiteninhalt erkennbar. Prüfe den Dateivergleich oder stelle eine statische HTML-Ausgabe bereit.',
  missing: 'Diese Seite gibt es in diesem Stand nicht. Wähle eine andere Seite oder sieh dir die Änderungen an.',
  unavailable: 'Diese Seite kann nicht sicher angezeigt werden. Prüfe die Dateien lokal im Ordner der Git-Kopie.',
  legacy: 'Diese ältere Kopie hat keine gespeicherte Basisansicht. Vergleiche die beiden Commits lokal in Git.',
  failed: 'Die Aufnahme ist fehlgeschlagen. Öffne das Projekt erneut oder prüfe die Änderungen im Dateivergleich.',
};

function ProjectImage({ frame, page, label, disabled, navigate }: {
  frame: JointProjectFrame; page: string; label: string; disabled: boolean; navigate: (page: string) => void;
}) {
  if (frame.kind !== 'image') return <p className="joint-web-hint" role="status">{tips[frame.kind]}</p>;
  if (!frame.image.startsWith('data:image/png;base64,')) return <p role="alert">{tips.failed}</p>;
  return <>
    <div className="joint-web-scroll" tabIndex={0} role="region" aria-label={'Projektseite ' + page}>
      <div className="joint-web-page" style={{ maxWidth: frame.width }}>
        <img src={frame.image} width={frame.width} height={frame.height} alt={label + ' von ' + page} draggable={false} />
        {frame.links.map((link, index) => <button type="button" key={index} className="joint-web-link"
          disabled={disabled} aria-label={'Seite ' + link.page + ' öffnen'} title={link.page}
          style={{ left: 100 * link.x / frame.width + '%', top: 100 * link.y / frame.height + '%',
            width: 100 * link.width / frame.width + '%', height: 100 * link.height / frame.height + '%' }}
          onClick={() => navigate(link.page)} />)}
      </div>
    </div>
    {frame.incomplete && <p>Einige Inhalte sind gesperrt oder fehlen. Prüfe lokale Verweise und die geänderten Dateien.</p>}
    {frame.clipped && <p>Die Aufnahme zeigt einen Ausschnitt. Prüfe lange oder breite Seiten auch im Projekt.</p>}
  </>;
}

export function TeamJointProject({ project, loading, load, close }: {
  project: JointProjectPreview; loading: boolean; load: Navigate; close: () => void;
}) {
  const { current, base, page, pages, viewport, commit, baseCommit } = project;
  const [view, setView] = useState<View>(page ? 'current' : 'changes');
  const back = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { back.current?.focus(); }, []);
  useLayoutEffect(() => {
    if (panel.current && !panel.current.contains(document.activeElement)) panel.current.focus({ preventScroll: true });
  }, [project]);
  return <section className="joint-project" aria-label="Projektvorschau">
    <div className="joint-web-title">
      <button className="text-button" type="button" ref={back} onClick={close}>
        <ArrowLeft size={16} aria-hidden="true" />Zum Prüfbericht</button>
      <span>Lokale Vorschau · Keine Übernahme ins Projekt</span>
    </div>
    <div className="joint-web-bar">
      <div role="group" aria-label="Vergleich" className="joint-web-views">
        <button type="button" aria-pressed={view === 'current'} onClick={() => setView('current')} disabled={!page}>
          Prüfstand <code title={commit}>{commit.slice(0, 8)}</code></button>
        <button type="button" aria-pressed={view === 'base'} onClick={() => setView('base')} disabled={!page}>
          Git-Basis <code title={baseCommit}>{baseCommit.slice(0, 8)}</code></button>
        <button type="button" aria-pressed={view === 'changes'} onClick={() => setView('changes')}>
          Änderungen <span>{project.changes.length}</span></button>
      </div>
      {page && view !== 'changes' && <div className="joint-web-navigation">
        {pages.length > 1 ? <select aria-label="Projektseite" value={page} disabled={loading}
          onChange={event => load(event.currentTarget.value, viewport)}>
          {pages.map(name => <option value={name} key={name}>{name}</option>)}
        </select> : <span>{page}</span>}
        <div role="group" aria-label="Ansichtsbreite">
          <button type="button" disabled={loading} onClick={() => { if (viewport !== 'desktop') load(page, 'desktop'); }} aria-pressed={viewport === 'desktop'}
            title="Desktop · 1280 px" aria-label="Desktop · 1280 px"><Monitor size={17} /></button>
          <button type="button" disabled={loading} onClick={() => { if (viewport !== 'mobile') load(page, 'mobile'); }} aria-pressed={viewport === 'mobile'}
            title="Mobil · 390 px" aria-label="Mobil · 390 px"><Smartphone size={17} /></button>
        </div>
      </div>}
    </div>
    {!page && <p className="joint-web-hint">Keine geeignete HTML-Seite gefunden. Für eine Webvorschau braucht die Kopie
      eine statische HTML-Datei mit lokalen Ressourcen. Prüfe hier die Änderungen oder öffne den Ordner im Prüfbericht.</p>}
    {loading && <p role="status">Die Seite wird lokal geprüft und dargestellt …</p>}
    <div className="joint-web-surface" aria-busy={loading} tabIndex={-1} ref={panel}>
      {view === 'changes' || !page ? <ProjectDiff files={project.changes} />
        : <ProjectImage key={page + viewport} frame={view === 'current' ? current : base}
          label={view === 'current' ? 'Prüfstand' : 'Git-Basis'} page={page} disabled={loading}
          navigate={next => load(next, viewport)} />}
    </div>
    {view !== 'changes' && <p>Statische Aufnahme mit lokalen Seitenlinks. Projektskripte, Formulare und externe Inhalte sind gesperrt.</p>}
  </section>;
}
