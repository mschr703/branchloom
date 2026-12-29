import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { removeProfileAfter } from './smoke-profile.mjs';

const require = createRequire(import.meta.url);
const outputDirectory = process.env.BRANCHLOOM_BOARD_ACTUAL_OUTPUT ?? mkdtempSync(join(tmpdir(), 'branchloom-board-actual-'));
if (!isAbsolute(outputDirectory)) throw new Error('BRANCHLOOM_BOARD_ACTUAL_OUTPUT must be absolute.');
const child = spawn(require('electron'), ['.', '--studio-smoke-board-actual',
  '--disable-gpu', '--force-device-scale-factor=1', '--disable-backgrounding-occluded-windows',
  '--disable-features=CalculateNativeWinOcclusion', '--disable-renderer-backgrounding'], {
  cwd: process.cwd(), windowsHide: true,
  env: { ...process.env, JARVIS_STUDIO_DEV_SERVER: '0', BRANCHLOOM_BOARD_ACTUAL_OUTPUT: outputDirectory },
  stdio: ['ignore', 'pipe', 'pipe'],
});
void removeProfileAfter(child);
let output = '';
let errors = '';
const timeout = setTimeout(() => { child.kill(); errors += '\nActual Board smoke timed out.'; }, 120_000);
child.stdout.on('data', (chunk) => { output += chunk.toString(); });
child.stderr.on('data', (chunk) => { errors += chunk.toString(); });
child.on('error', (error) => { clearTimeout(timeout); console.error(error); process.exitCode = 1; });
child.on('exit', (code) => {
  clearTimeout(timeout);
  const files = ['kanban-light.png', 'table-light.png', 'table-dark.png', 'table-narrow.png', 'table-editing.png', 'table-editing-narrow.png', 'sessions-light.png', 'sessions-narrow.png', 'activity-terminal.png',
    'activity-terminal-dark.png', 'activity-terminal-narrow.png', 'activity-terminal-narrow-dark.png'];
  if (code !== 0 || !output.includes('STUDIO_SMOKE_BOARD_ACTUAL_OK') || files.some((file) => !existsSync(join(outputDirectory, file)))) {
    console.error(errors || output || `Electron exited with ${code}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Actual Board smoke passed. Screenshots: ${outputDirectory}`);
});
