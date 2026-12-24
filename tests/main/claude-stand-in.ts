import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { onTestFinished, vi } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';

/** One start of the program: an answer, or what goes wrong. */
export type Turn = { answer: unknown } | 'limit' | 'signed out' | 'key refused' | 'unknown model' | 'too old' | 'uses a tool' | 'never fits' | 'crash' | 'silent';
export interface Start { args: string[]; env: NodeJS.ProcessEnv; cwd: string; stdin: string; files: string[] }

/* The events are shortened copies of what Claude Code 2.1.357 wrote against a local test server, without an account and without a model. */
const program = `
const { appendFileSync, existsSync, readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
let stdin = '';
process.stdin.setEncoding('utf8').on('data', text => { stdin += text; }).on('end', () => {
  const log = join(__dirname, 'starts.jsonl'), before = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\\n').length : 0;
  appendFileSync(log, JSON.stringify({ args: process.argv.slice(2), env: process.env, cwd: process.cwd(), stdin, files: readdirSync('.') }) + '\\n');
  const turns = JSON.parse(readFileSync(join(__dirname, 'turns.json'), 'utf8')), turn = turns[Math.min(before, turns.length - 1)];
  const say = event => process.stdout.write(JSON.stringify(event) + '\\n');
  const usage = { input_tokens: 100, cache_creation_input_tokens: 20, cache_read_input_tokens: 30, output_tokens: 9 };
  const refuse = (error, text) => {
    say({ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text }] }, error, is_api_error_message: true });
    say({ type: 'result', subtype: 'success', is_error: true, result: text, usage: { input_tokens: 0, output_tokens: 0 } });
    process.exitCode = 1;
  };
  if (turn === 'too old') { process.stderr.write("error: unknown option '--safe-mode'\\n"); process.exitCode = 1; return; }
  say({ type: 'system', subtype: 'init', tools: ['StructuredOutput'], mcp_servers: [] });
  if (turn === 'crash') process.exitCode = 3;
  else if (turn === 'silent') setInterval(() => {}, 1000);
  else if (turn === 'limit') refuse('rate_limit', 'API Error: Request rejected (429)');
  else if (turn === 'signed out') refuse('authentication_failed', 'Not logged in · Please run /login');
  else if (turn === 'unknown model') refuse('model_not_found', "There's an issue with the selected model (x).");
  else if (turn === 'key refused') { let attempt = 0; setInterval(() => say({ type: 'system', subtype: 'api_retry', attempt: ++attempt, max_retries: 10, error_status: 401, error: 'authentication_failed' }), 50); }
  else if (turn === 'uses a tool') { say({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } }); setInterval(() => {}, 1000); }
  else if (turn === 'never fits') { say({ type: 'result', subtype: 'error_max_structured_output_retries', is_error: true, usage }); process.exitCode = 1; }
  else {
    say({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'StructuredOutput', input: turn.answer }] } });
    say({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: turn.answer, usage });
  }
});
`;

/** The app looks for programs outside of PATH too. No test may find or start what is installed on this device. */
export function hideInstalledPrograms(folder: string) {
  for (const place of ['LOCALAPPDATA', 'USERPROFILE', 'HOME']) vi.stubEnv(place, folder);
}

/** A small program in place of Claude Code. It starts like the real one, through the operating system. */
export function claudeStandIn(...turns: Turn[]) {
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-claude-stand-in-')), windows = process.platform === 'win32';
  onTestFinished(() => removeFolder(folder));
  const command = join(folder, windows ? 'claude.cmd' : 'claude');
  // On Windows it lies where npm puts the real one. Only that place is trusted when no path is given.
  const home = windows ? join(folder, 'node_modules', '@anthropic-ai', 'claude-code') : folder;
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'turns.json'), JSON.stringify(turns));
  if (windows) {
    writeFileSync(join(home, 'cli.js'), program);
    writeFileSync(command, '@ECHO off\r\n"%_prog%" "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n');
  } else {
    writeFileSync(command, `#!${process.execPath}\n${program}`);
    chmodSync(command, 0o755);
  }
  const log = join(home, 'starts.jsonl');
  // Meant as PATH: the stand-in comes first, and under Windows its wrapper needs to find Node.
  const path = windows ? folder + delimiter + dirname(process.execPath) : folder;
  return { command, folder, path, starts: () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line) as Start) : [] };
}
