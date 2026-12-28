import { createHash } from 'node:crypto';
import type { ResultTrial, ResultTrialPage, ResultTrialView } from '../shared/result-batch';
import { staticSnapshot } from './project-static-preview';
import { StaticSite } from './team-joint-project';
import { MAX_WEB_BYTES, MAX_WEB_FILES, webType } from './team-joint-project-base';
import { localProject } from './worktree-basis';
import type { StudioStore } from './store';

const changed = 'Der Prüfstand hat sich geändert. Öffne den Bericht erneut.';
const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const fingerprint = (site: StaticSite) => digest([...site.files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([path, file]) =>
  [path, createHash('sha256').update(file.bytes).digest('hex')]));
const pages = (site: StaticSite) => [...site.files].filter(([, file]) =>
  file.mime.startsWith('text/html')).map(([path]) => path).sort();

function project(store: StudioStore, projectId: string) {
  if (!projectId || typeof projectId !== 'string' || !localProject(store, projectId)) throw Error(changed);
  return store.project(projectId).path;
}

function install(store: StudioStore) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS result_trials (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    id TEXT NOT NULL, report TEXT NOT NULL, manifest TEXT NOT NULL, incomplete INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS result_trial_files (
    project_id TEXT NOT NULL REFERENCES result_trials(project_id) ON DELETE CASCADE,
    path TEXT NOT NULL, content BLOB NOT NULL, PRIMARY KEY (project_id, path)
  );
  CREATE TRIGGER IF NOT EXISTS result_trials_forget_card AFTER DELETE ON cards BEGIN
    DELETE FROM result_trials WHERE project_id=OLD.project_id AND EXISTS (
      SELECT 1 FROM json_each(report, '$.cards') WHERE json_extract(value, '$.cardId')=OLD.id
    );
  END;`);
}

/** Only collect verified, committed bytes. The disposable checkout will later run the approved script. */
export async function collectTrialSite(path: string, head: string) {
  const snapshot = await staticSnapshot(path, head, AbortSignal.timeout(45_000));
  const site = new StaticSite();
  for (const [name, { bytes }] of snapshot.files) {
    const mime = webType(name);
    if (mime) site.put(name, mime, bytes);
    else site.incomplete = true;
  }
  if (!site.files.has('index.html')) throw Error('Die Startseite lässt sich nicht sicher für die Vorschau speichern.');
  return site;
}

function currentId(store: StudioStore, projectId: string): string | undefined {
  if (!store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='result_trials'").get()) return;
  return store.db.prepare('SELECT id FROM result_trials WHERE project_id=?').pluck().get(projectId) as string | undefined;
}

/** One successful report and its assets replace the previous set atomically. No tests or checkout paths are stored. */
export function beginTrial(store: StudioStore, projectId: string) {
  const root = project(store, projectId);
  const previous = currentId(store, projectId);
  return (details: Omit<ResultTrial, 'id' | 'pages'>, site: StaticSite, validate: () => void): ResultTrial => {
    const manifest = fingerprint(site);
    const report = { ...details, pages: pages(site) };
    const json = JSON.stringify(report);
    const id = digest([root, json, manifest, site.incomplete]);
    store.db.transaction(() => {
      if (project(store, projectId) !== root || details.projectId !== projectId || currentId(store, projectId) !== previous)
        throw Error(changed);
      validate();
      install(store);
      store.db.prepare('DELETE FROM result_trials WHERE project_id=?').run(projectId);
      store.db.prepare('INSERT INTO result_trials (project_id, id, report, manifest, incomplete) VALUES (?, ?, ?, ?, ?)')
        .run(projectId, id, json, manifest, Number(site.incomplete));
      const put = store.db.prepare('INSERT INTO result_trial_files (project_id, path, content) VALUES (?, ?, ?)');
      for (const [name, { bytes }] of site.files) put.run(projectId, name, bytes);
    }).immediate();
    return { ...report, id };
  };
}

function load(store: StudioStore, projectId: string) {
  const root = project(store, projectId);
  if (!currentId(store, projectId)) return null;
  const row = store.db.prepare('SELECT id, report, manifest, incomplete FROM result_trials WHERE project_id=?')
    .get(projectId) as { id: string; report: string; manifest: string; incomplete: number };
  if (!row || row.id !== digest([root, row.report, row.manifest, !!row.incomplete])) throw Error(changed);
  const report: ResultTrial = { ...JSON.parse(row.report), id: row.id };
  if (report.projectId !== projectId || report.cards.some(({ cardId }) => store.card(cardId).projectId !== projectId))
    throw Error(changed);
  return { report, manifest: row.manifest, incomplete: !!row.incomplete };
}

export function lastResultTrial(store: StudioStore, projectId: string): ResultTrial | null {
  return load(store, projectId)?.report ?? null;
}

export async function resultTrialPage(store: StudioStore, input: ResultTrialPage): Promise<ResultTrialView> {
  const { projectId, id, page, viewport } = input;
  const saved = load(store, projectId);
  if (!saved || saved.report.id !== id || !saved.report.pages.includes(page) ||
    (viewport !== 'desktop' && viewport !== 'mobile')) throw Error(changed);
  const site = new StaticSite();
  const files = store.db.prepare('SELECT path, content FROM result_trial_files WHERE project_id=?');
  let total = 0;
  for (const { path, content } of files.iterate(projectId) as Iterable<{ path: string; content: Buffer }>) {
    const mime = webType(path);
    total += content.length;
    if (!mime || site.files.size >= MAX_WEB_FILES || total > MAX_WEB_BYTES) throw Error(changed);
    site.put(path, mime, content);
    if (site.incomplete) throw Error(changed);
  }
  if (fingerprint(site) !== saved.manifest || !site.files.has(page)) throw Error(changed);
  site.incomplete = saved.incomplete;
  const frame = await site.frame(page, viewport);
  if (lastResultTrial(store, projectId)?.id !== id) throw Error(changed);
  return { projectId, id, page, viewport, frame };
}
