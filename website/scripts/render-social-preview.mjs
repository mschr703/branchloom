import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const websiteRoot = resolve(__dirname, '..');
const repoRoot = resolve(websiteRoot, '..');
const renderDir = join(websiteRoot, '.social-render');

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('No Chromium-based browser found. Set CHROME_PATH to render social preview images.');
}

function buildCardHtml({ width, height, fontUrl, logoSvg, screenshotDataUri }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  @font-face {
    font-family: 'IBM Plex Sans Variable';
    src: url('${fontUrl}') format('woff2');
    font-weight: 100 700;
    font-style: normal;
    font-display: block;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: #f6f5f2;
    color: #25262a;
    font-family: 'IBM Plex Sans Variable', 'Segoe UI', system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    width: 100%;
    height: 100%;
    display: grid;
    grid-template-columns: 526px 1fr;
    background: #f6f5f2;
    border: 1px solid #d8d5ce;
  }
  .copy {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 52px 44px 48px 54px;
    background: #f6f5f2;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .brand-mark {
    width: 40px;
    height: 40px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #ffffff;
    border: 1px solid #d8d5ce;
    border-radius: 10px;
    padding: 6px;
  }
  .brand-mark svg {
    width: 100%;
    height: 100%;
  }
  .brand-name {
    font-size: 24px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: #25262a;
  }
  .main {
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  h1 {
    font-size: 40px;
    line-height: 1.12;
    font-weight: 650;
    letter-spacing: -0.028em;
    color: #25262a;
  }
  p.lead {
    font-size: 18px;
    line-height: 1.5;
    font-weight: 420;
    color: #555860;
    max-width: 39ch;
  }
  .meta {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 20px;
    border-top: 1px solid #d8d5ce;
  }
  .meta-line {
    font-size: 14px;
    font-weight: 500;
    color: #275d48;
    letter-spacing: -0.005em;
  }
  .meta-sub {
    font-size: 13.5px;
    color: #63666f;
  }
  .stage {
    position: relative;
    background: #eeece7;
    border-left: 1px solid #d8d5ce;
    padding: 36px 0 0 34px;
    overflow: hidden;
  }
  .window-frame {
    width: 920px;
    border-top-left-radius: 12px;
    overflow: hidden;
    border-top: 1px solid #cbc7be;
    border-left: 1px solid #cbc7be;
    background: #ffffff;
    box-shadow: -10px 12px 32px rgba(37, 38, 42, 0.08);
  }
  .window-frame img {
    display: block;
    width: 100%;
    height: auto;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="copy">
      <div class="brand">
        <div class="brand-mark">${logoSvg}</div>
        <span class="brand-name">Branchloom</span>
      </div>
      <div class="main">
        <h1>Plan together.<br>Build with your agents.</h1>
        <p class="lead">Windows workspace for Codex, Claude Code, Gemini CLI and Antigravity — uniting Kanban, visual whiteboards, isolated Git worktrees and team review.</p>
      </div>
      <div class="meta">
        <div class="meta-line">Coding agent orchestration &amp; visual project planning</div>
        <div class="meta-sub">Windows 11 desktop &mdash; github.com/mschr703/branchloom</div>
      </div>
    </div>
    <div class="stage">
      <div class="window-frame">
        <img src="${screenshotDataUri}" alt="">
      </div>
    </div>
  </div>
</body>
</html>`;
}

function renderTarget(browser, { width, height, outPath, fontUrl, logoSvg, screenshotDataUri }) {
  mkdirSync(renderDir, { recursive: true });
  mkdirSync(dirname(outPath), { recursive: true });
  const htmlPath = join(renderDir, `card-${width}x${height}.html`);
  writeFileSync(htmlPath, buildCardHtml({ width, height, fontUrl, logoSvg, screenshotDataUri }), 'utf8');
  const fileUrl = pathToFileURL(htmlPath).href;
  execFileSync(browser, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    `--window-size=${width},${height}`,
    `--screenshot=${outPath}`,
    fileUrl,
  ], { stdio: 'pipe', timeout: 30_000 });
}

const browser = findBrowser();
const fontPath = join(
  websiteRoot,
  'node_modules',
  '@fontsource-variable',
  'ibm-plex-sans',
  'files',
  'ibm-plex-sans-latin-wght-normal.woff2',
);
const logoSvg = readFileSync(join(websiteRoot, 'src', 'assets', 'branchloom-mark.svg'), 'utf8').trim();
const boardPng = readFileSync(join(websiteRoot, 'src', 'assets', 'media', 'atlas-board.png'));
const screenshotDataUri = `data:image/png;base64,${boardPng.toString('base64')}`;
const fontUrl = pathToFileURL(fontPath).href;

const targets = [
  { width: 1280, height: 640, outPath: join(repoRoot, 'docs', 'assets', 'branchloom-social-preview.png') },
  { width: 1200, height: 630, outPath: join(websiteRoot, 'src', 'assets', 'og-image.png') },
];

try {
  for (const target of targets) {
    renderTarget(browser, { ...target, fontUrl, logoSvg, screenshotDataUri });
    console.log(`Rendered ${target.width}x${target.height} -> ${target.outPath}`);
  }
} finally {
  rmSync(renderDir, { recursive: true, force: true });
}
