import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeProfileAfter } from './smoke-profile.mjs';

const require = createRequire(import.meta.url);
const explicitIndex = process.argv.indexOf('--executable');
const explicitExecutable = explicitIndex < 0 ? null : process.argv[explicitIndex + 1];
if (explicitIndex >= 0 && !explicitExecutable) throw new Error('--executable braucht einen Pfad');
const timeoutIndex = process.argv.indexOf('--timeout-ms');
// The broad smoke includes real Git, browser, and PTY flows. A local source
// run completed after the former six-minute limit; keep a bounded ten-minute
// cap for this broad mode while focused smokes retain their shorter limits.
const timeoutMs = timeoutIndex < 0 ? 600_000 : Number(process.argv[timeoutIndex + 1]);
if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 30_000 || timeoutMs > 600_000) {
  throw new Error('--timeout-ms must be an integer between 30000 and 600000');
}
const packaged = process.argv.includes('--package') || explicitExecutable !== null;
const f06 = process.argv.includes('--f06');
const f01 = process.argv.includes('--f01');
const f03 = process.argv.includes('--f03');
const g02 = process.argv.includes('--g02');
const g02Staged = process.argv.includes('--g02-staged');
const g02Auto = process.argv.includes('--g02-auto');
const queueAutoQa = process.argv.includes('--queue-auto-qa');
const usage = process.argv.includes('--usage');
const changelog = process.argv.includes('--changelog');
const whiteboard = process.argv.includes('--whiteboard');
const ideaSelection = process.argv.includes('--idea-selection');
const cardLifecycle = process.argv.includes('--card-lifecycle');
const chatCanvas = process.argv.includes('--chat-canvas');
const chatIdea = process.argv.includes('--chat-idea');
const memoryLink = process.argv.includes('--memory-link');
const teamWorkspace = process.argv.includes('--team-workspace');
const teamAiSuccess = teamWorkspace && Boolean(process.env.BRANCHLOOM_TEAM_AI_SUCCESS_MODEL);
const designPreview = process.argv.includes('--design-preview');
if (Number(f01) + Number(f03) + Number(f06) + Number(g02) + Number(g02Staged) + Number(g02Auto) + Number(queueAutoQa) + Number(usage) + Number(changelog) + Number(whiteboard) + Number(ideaSelection) + Number(cardLifecycle) + Number(chatCanvas) + Number(chatIdea) + Number(memoryLink) + Number(teamWorkspace) + Number(designPreview) > 1) throw new Error('Choose one focused smoke mode.');
const previewDirectory = designPreview ? mkdtempSync(join(tmpdir(), 'branchloom-design-preview-')) : null;
const ideaSelectionDirectory = ideaSelection ? mkdtempSync(join(tmpdir(), 'branchloom-idea-selection-')) : null;
const chatIdeaDirectory = chatIdea ? mkdtempSync(join(tmpdir(), 'branchloom-chat-idea-')) : null;
const desktopPreview = designPreview ? process.env.BRANCHLOOM_DESIGN_PREVIEW_SCREENSHOT ?? join(previewDirectory, 'desktop.png') : null;
const mobilePreview = designPreview ? process.env.BRANCHLOOM_DESIGN_PREVIEW_MOBILE_SCREENSHOT ?? join(previewDirectory, 'narrow.png') : null;
const executable = explicitExecutable ?? (packaged
  ? join(process.cwd(), 'out', 'Branchloom-win32-x64', 'Branchloom.exe')
  : require('electron'));
if (!existsSync(executable)) throw new Error(`Electron-Binary fehlt: ${executable}`);
const smokeFlag = f01 ? '--studio-smoke-f01' : f03 ? '--studio-smoke-f03' : f06 ? '--studio-smoke-f06' : g02 ? '--studio-smoke-g02' : g02Staged ? '--studio-smoke-g02-staged'
  : g02Auto ? '--studio-smoke-g02-auto' : queueAutoQa ? '--studio-smoke-queue-auto-qa' : usage ? '--studio-smoke-usage' : changelog ? '--studio-smoke-changelog' : whiteboard ? '--studio-smoke-whiteboard' : ideaSelection ? '--studio-smoke-idea-selection' : cardLifecycle ? '--studio-smoke-card-lifecycle' : chatCanvas ? '--studio-smoke-chat-canvas' : chatIdea ? '--studio-smoke-chat-idea' : memoryLink ? '--studio-smoke-memory-link' : teamWorkspace ? '--studio-smoke-team-workspace' : '--studio-smoke';
const selectedSmokeFlag = designPreview ? '--studio-smoke-design-preview' : smokeFlag;
const args = packaged ? [selectedSmokeFlag] : ['.', selectedSmokeFlag];
if (process.argv.includes('--reduced-motion')) args.unshift('--force-prefers-reduced-motion');
const child = spawn(executable, args, {
  cwd: process.cwd(), windowsHide: true,
  env: { ...process.env, JARVIS_STUDIO_DEV_SERVER: '0', ...(designPreview ? { BRANCHLOOM_DESIGN_PREVIEW_SCREENSHOT: desktopPreview, BRANCHLOOM_DESIGN_PREVIEW_MOBILE_SCREENSHOT: mobilePreview } : {}),
    ...(ideaSelection ? { BRANCHLOOM_IDEA_SELECTION_OUTPUT: ideaSelectionDirectory } : {}),
    ...(chatIdea ? { BRANCHLOOM_CHAT_IDEA_OUTPUT: chatIdeaDirectory } : {}) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
void removeProfileAfter(child);
let stdout = '';
let stderr = '';
let firstFailure = '';
child.stdout.on('data', (chunk) => { stdout = (stdout + chunk.toString()).slice(-10000); });
child.stderr.on('data', (chunk) => {
  const text = chunk.toString();
  if (firstFailure) firstFailure = (firstFailure + text).slice(0, 6000);
  else {
    // Shutdown can produce many IPC errors after the original assertion. Keep
    // that first failure even when it falls out of the bounded stderr tail.
    const candidate = stderr.slice(-256) + text;
    const marker = candidate.search(/(?:STUDIO_SMOKE|G02(?:_STAGED)?)_[A-Z_]*FAILED/);
    if (marker >= 0) firstFailure = candidate.slice(marker, marker + 6000);
  }
  stderr = (stderr + text).slice(-10000);
});
let timedOut = false;
const timeout = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
let spawnError = false;
child.on('error', (error) => {
  spawnError = true;
  clearTimeout(timeout);
  console.error(`Electron-Start fehlgeschlagen: ${error.message}`);
  process.exitCode = 1;
});
// exit can precede the final stdout and stderr chunks, including the first
// failure and the completion marker. Wait for both streams to drain.
child.on('close', (code) => {
  clearTimeout(timeout);
  if (spawnError) return;
  const expectedMarker = f01 ? 'STUDIO_SMOKE_F01_OK' : f03 ? 'STUDIO_SMOKE_F03_OK' : f06 ? 'STUDIO_SMOKE_F06_OK' : g02 ? 'G02_SMOKE_OK' : g02Staged ? 'G02_STAGED_SMOKE_OK'
    : g02Auto ? 'G02_AUTO_SMOKE_OK' : queueAutoQa ? 'STUDIO_SMOKE_QUEUE_AUTO_QA_OK' : usage ? 'STUDIO_SMOKE_USAGE_OK' : changelog ? 'STUDIO_SMOKE_CHANGELOG_OK' : whiteboard ? 'STUDIO_SMOKE_WHITEBOARD_OK' : ideaSelection ? 'STUDIO_SMOKE_IDEA_SELECTION_OK' : cardLifecycle ? 'STUDIO_SMOKE_CARD_LIFECYCLE_OK' : chatCanvas ? 'STUDIO_SMOKE_CHAT_CANVAS_OK' : chatIdea ? 'STUDIO_SMOKE_CHAT_IDEA_OK' : memoryLink ? 'STUDIO_SMOKE_MEMORY_LINK_OK' : teamWorkspace ? 'STUDIO_SMOKE_TEAM_WORKSPACE_OK' : 'STUDIO_SMOKE_OK';
  const marker = designPreview ? 'STUDIO_SMOKE_DESIGN_PREVIEW_OK' : expectedMarker;
  const ideaCaptures = ideaSelection ? ['setup-short-light.png', 'setup-short-dark.png', 'desktop-light.png', 'desktop-dark.png', 'narrow-light.png', 'narrow-dark.png',
    'placement-desktop-light.png', 'placement-narrow-dark.png',
    'idea-disclosure-desktop-light.png', 'idea-disclosure-narrow-dark.png',
    'synthesis-process-preview-desktop-light.png', 'synthesis-process-preview-narrow-dark.png']
    .every((name) => existsSync(join(ideaSelectionDirectory, name))) : true;
  const chatIdeaCaptures = chatIdea ? ['setup-short-light.png', 'setup-short-dark.png']
    .every((name) => existsSync(join(chatIdeaDirectory, name))) : true;
  if (code === 0 && stdout.includes(marker) && ideaCaptures && chatIdeaCaptures && (!designPreview || (existsSync(desktopPreview) && existsSync(mobilePreview)))) {
    if (designPreview) {
      console.log(`Hidden design preview passed. Desktop: ${desktopPreview} · Narrow: ${mobilePreview}`);
      return;
    }
    if (ideaSelection) {
      console.log(`Source build: unconfigured workflow-agent guidance, retained draft question, reviewed synthesis and plan lineage; separate idea position preview, explicit card insertion, Board/Table identity, synthesis sources processed into one task with exact card-detail links after restart, preflight model-context notice, sixteen visual captures, and no agent session or model call passed. Captures: ${ideaSelectionDirectory}`);
      return;
    }
    console.log(f01 ? `${packaged ? 'Paket' : 'Quellbuild'}: F01 saved project profile, two visible card previews with distinct live worktree versions, browser tabs, logs, independent stop and reload passed.`
      : f03 ? `${packaged ? 'Paket' : 'Quellbuild'}: F03-Kartenansicht, bewusst gespeicherte Revision, Dreifachvergleich, Konfliktwahl, Wiederöffnen und veraltete Zieldatei erfolgreich.`
      : f06 ? `${packaged ? 'Paket' : 'Quellbuild'}: F06 board revision, live CLI delivery, source cleanup evidence, reload and stopped-session guard passed.`
      : g02 ? `${packaged ? 'Package' : 'Source build'}: two finished cards queued in order; first reviewed/tested fast-forward, then both states joined in a folder of their own, a clean step back, test, review and explicit second integration with a restart receipt passed.`
      : g02Staged ? `${packaged ? 'Package' : 'Source build'}: G02 merge interrupted before its commit, one click to go on, exact merge parents/tree and untouched target/original card passed.`
      : g02Auto ? `${packaged ? 'Paket' : 'Quellbuild'}: G02 automatic policy, current review/test evidence, project pause, background fast-forward and restart receipt passed.`
      : queueAutoQa ? `${packaged ? 'Package' : 'Source build'}: approved queue npm test, managed local preview, real Electron browser QA and screenshot, saved receipt, stopped server, and reviewed automatic fast-forward passed.`
      : usage ? `${packaged ? 'Paket' : 'Quellbuild'}: Usage origin, workflow links, unknown tokens and visible navigation passed.`
      : changelog ? `${packaged ? 'Paket' : 'Quellbuild'}: Changelog integration receipt, Git ancestry, review/test snapshot, card link and saved-session link passed.`
      : whiteboard ? `${packaged ? 'Package' : 'Source build'}: saved Whiteboard, tracked-source preview, keyboard evidence, free note and checklist drafts, explicit acceptance, section creation and idea-to-card flow passed.`
      : cardLifecycle ? `${packaged ? 'Package' : 'Source build'}: trash cancel/confirm, kept work, archive, reload persistence and permanent deletion passed.`
      : chatCanvas ? `${packaged ? 'Package' : 'Source build'}: project chat history after reload, explicit canvas save and persisted Whiteboard node passed.`
      : chatIdea ? `${packaged ? 'Package' : 'Source build'}: unconfigured workflow-agent guidance with retained question and two short-window captures, synthetic idea agent reply, structured position after a canonical card, editable private preview, explicit idea save, exact idea link, fresh placement preview and similarity panel passed; no real model call, new card, queue change or agent run. Captures: ${chatIdeaDirectory}`
      : memoryLink ? `${packaged ? 'Package' : 'Source build'}: saved run, same-project Memory note, graph edge, provenance inspector and note navigation passed.`
      : teamWorkspace ? `${packaged ? 'Package' : 'Source build'}: visible team setup, separate member credentials, presence, revisioned card controls, shared Whiteboard drafts, sub-board and selection, local Ollama missing-model error without team write or agent start, ${teamAiSuccess ? 'grounded local model answer, source-bound follow-up without team write, and explicit human Share visible in Teamgespräch, ' : ''}owner promotion, member plan request and two-box bundle with visible admin approval and no agent run, source-bound manager calendar link to the current team event, two-member human project discussion with encrypted offline send, reload, no automatic replay, explicit single retry, protected Whiteboard outbox after reload with explicit retry, offline card-draft replay, coordinator reconnect and retained owner credential passed.`
      : `${packaged ? 'Paket' : 'Quellbuild'}: Renderer, IPC, SQLite, Terminal/Agenten-PTY, Board, Ideenraum, Aufgabenklärung, Whiteboard, Kartenkontext mit bestätigtem Anhang-, Whiteboard-Dateibox- und Design-Beleg-Drop, lokale Karten-QA mit mehreren Routen, DOM-Hinweisen und Screenshots, visueller Vergleich, gespeicherte Prüfgrößenansicht, Design-Aufnahmen in drei Größen, Changelog-Quellwahl und Memory-Übernahme erfolgreich.`);
  } else {
    console.error(timedOut ? `Electron-Smoke nach ${timeoutMs / 1000} Sekunden ohne Abschluss-Signal abgebrochen.` : `Electron-Smoke fehlgeschlagen (Exit ${code ?? 'unbekannt'}).`);
    if (stdout.trim()) console.error(`Recent app stdout:\n${stdout.slice(-8000)}`);
    if (firstFailure.trim()) console.error(`First app failure:\n${firstFailure}`);
    if (stderr.trim()) console.error(`Recent app stderr:\n${stderr.slice(firstFailure ? -4000 : -8000)}`);
    process.exitCode = 1;
  }
});
