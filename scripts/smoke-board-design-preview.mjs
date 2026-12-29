import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { removeProfileAfter } from './smoke-profile.mjs';

const require = createRequire(import.meta.url);
const outputDirectory = process.env.BRANCHLOOM_BOARD_PREVIEW_OUTPUT ?? mkdtempSync(join(tmpdir(), 'branchloom-board-preview-'));
if (!isAbsolute(outputDirectory)) throw new Error('BRANCHLOOM_BOARD_PREVIEW_OUTPUT must be an absolute path.');
const executable = require('electron');
const child = spawn(executable, ['.', '--studio-smoke-board-design-preview'], {
  cwd: process.cwd(),
  windowsHide: true,
  env: { ...process.env, JARVIS_STUDIO_DEV_SERVER: '0', BRANCHLOOM_BOARD_PREVIEW_OUTPUT: outputDirectory },
  stdio: ['ignore', 'pipe', 'pipe'],
});
void removeProfileAfter(child);
let output = '';
let failure = '';
const timeout = setTimeout(() => { failure = 'Board design preview timed out.'; child.kill(); }, 120_000);
child.stdout.on('data', (chunk) => { output += chunk.toString(); });
child.stderr.on('data', (chunk) => { failure += chunk.toString(); });
child.on('error', (error) => { clearTimeout(timeout); console.error(error); process.exitCode = 1; });
child.on('exit', (code) => {
  clearTimeout(timeout);
  const files = ['table-light-area.png', 'table-light-stage.png', 'kanban-light.png', 'table-dark-stage.png', 'kanban-dark.png', 'table-light-narrow.png', 'table-dark-narrow.png'];
  if (code !== 0 || !output.includes('STUDIO_SMOKE_BOARD_DESIGN_PREVIEW_OK') || files.some((file) => !existsSync(join(outputDirectory, file)))) {
    console.error(failure || output || `Electron exited with ${code}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Board design preview passed. Screenshots: ${outputDirectory}`);
});
