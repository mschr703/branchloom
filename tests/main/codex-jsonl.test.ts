import { describe, expect, it } from 'vitest';
import { CodexJsonlOutput } from '../../src/main/codex-jsonl';
import { CommandEvidence } from '../../src/main/open-commands';

describe('Codex JSONL output', () => {
  it('binds parallel command output to its tool ID without trusting npm headers or messages', () => {
    const evidence = new CommandEvidence(), output = new CodexJsonlOutput(false, undefined, evidence);
    const feed = (type: string, id: string, more: object) => output.feed(JSON.stringify({ type, item: { type: 'command_execution', id, ...more } }) + '\n');
    feed('item.started', 'a', { command: 'npm test' });
    feed('item.started', 'b', { command: 'npm run lint' });
    feed('item.completed', 'b', { exit_code: 1, aggregated_output: '12 passed' });
    feed('item.completed', 'a', { exit_code: 0, aggregated_output: '> app@1.0.0 test\n> vitest run\n12 passed' });
    feed('item.completed', 'other', { command: 'vitest run', exit_code: 0, aggregated_output: '12 passed' });
    expect(evidence.runs()).toEqual([{ command: 'npm test', output: ['> app@1.0.0 test', '> vitest run', '12 passed'], good: true },
      { command: 'npm run lint', output: [], good: false }]);
  });

  it('labels an ephemeral thread ID as a local run ID, not a resumable chat', () => {
    const output = new CodexJsonlOutput(true);
    const id = '01a20afb-b90e-7e43-aabe-7d0a76dc3b63';
    expect(output.feed(`{"type":"thread.started","thread_id":"${id}"}\n`)).toEqual({
      display: `Codex-Lauf-ID (nicht zum Fortsetzen gespeichert): ${id}\r\n`, threadId: id,
    });
  });
  it('drains only bounded structured event metadata without persisting command, path, output or error text', () => {
    const output = new CodexJsonlOutput();
    const lines = [
      { type: 'turn.started', private: 'SECRET' },
      { type: 'item.started', item: { type: 'command_execution', command: 'print SECRET' } },
      { type: 'item.completed', item: { type: 'command_execution', command: 'print SECRET', aggregated_output: 'SECRET', exit_code: 0 } },
      { type: 'item.completed', item: { type: 'file_change', status: 'failed', changes: [{ path: 'C:/PRIVATE/SECRET.ts' }] } },
      { type: 'turn.completed', usage: { private: 'SECRET' } },
      { type: 'turn.failed', error: { message: 'SECRET' } },
    ];
    output.feed(lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
    const observed = output.drainEvents();
    expect([...observed]).toEqual([
      { kind: 'turn-started' }, { kind: 'command-started' },
      { kind: 'command-finished', result: 'completed', exitCode: 0 },
      { kind: 'file-change', result: 'failed', fileCount: 1 },
      { kind: 'turn-completed' }, { kind: 'error', result: 'failed' },
    ]);
    expect(JSON.stringify(observed)).not.toContain('SECRET');
    expect(output.drainEvents()).toEqual([]);
  });
  it('links only a structured thread.started event across PTY chunks', () => {
    const output = new CodexJsonlOutput();
    const id = '01a20afb-b90e-7e43-aabe-7d0a76dc3b63';
    expect(output.feed('{"type":"thread.st')).toEqual({ display: '', threadId: null });
    expect(output.feed(`arted","thread_id":"${id}"}\r\n`)).toEqual({ display: `Codex-Gespräch: ${id}\r\n`, threadId: id });
    expect(output.feed('{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n').display).toBe('OK\r\n');
    expect(output.feed('{"type":"thread.started","thread_id":"00000000-0000-0000-0000-000000000000"}\n').threadId).toBeNull();
  });

  it('recognizes a PTY-prefixed first event without showing raw JSON', () => {
    const output = new CodexJsonlOutput();
    const id = '01a20afb-b90e-7e43-aabe-7d0a76dc3b63';
    expect(output.feed(`\x1b[?25h\x1b]0;Synthetic terminal\x07{"type":"thread.started","thread_id":"${id}"}\r\n`))
      .toEqual({ display: `Codex-Gespräch: ${id}\r\n`, threadId: id });
  });

  it('never links malformed IDs or a thread.started string inside an agent message', () => {
    const output = new CodexJsonlOutput();
    const text = '{"type":"thread.started","thread_id":"00000000-0000-0000-0000-000000000000"}';
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }) + '\n').threadId).toBeNull();
    expect(output.feed('{"type":"thread.started","thread_id":"not-a-uuid"}\n').threadId).toBeNull();
    expect(output.feed('A CLI warning\n').display).toBe('A CLI warning\r\n');
  });

  it('shows observed command and file events while hiding machine-only JSON', () => {
    const output = new CodexJsonlOutput();
    expect(output.feed('{"type":"item.updated","item":{"type":"reasoning","text":"private scratch"}}\n').display).toBe('');
    expect(output.feed('{"type":"item.started","item":{"type":"command_execution","command":"npm test"}}\n').display).toBe('> npm test\r\n');
    expect(output.feed('{"type":"item.completed","item":{"type":"file_change","status":"completed","changes":[{"path":"src/app.ts"}]}}\n').display).toBe('Dateiänderung abgeschlossen: src/app.ts.\r\n');
    expect(output.feed('{"type":"unknown.future.event","private":"data"}\n').display).toBe('');
    expect(output.feed('{"type":"turn.completed","usage":{"input_tokens":20}}\n').display).toBe('Codex-Durchlauf beendet.\r\n');
  });

  it('ends a recorded command with its exit code and command, without exposing reasoning events', () => {
    const output = new CodexJsonlOutput();
    expect(output.feed('{"type":"item.started","item":{"type":"command_execution","command":"npm test"}}\n').display)
      .toBe('> npm test\r\n');
    expect(output.feed('{"type":"item.updated","item":{"type":"reasoning","text":"private scratch"}}\n').display).toBe('');
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution',
      command: 'npm test', aggregated_output: '2 tests passed\n', exit_code: 0 } }) + '\n').display)
      .toBe('2 tests passed\r\nBefehl beendet (Exit 0): npm test\r\n');
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution',
      command: 'npm run build', aggregated_output: 'compile error', exit_code: 1 } }) + '\n').display)
      .toBe('compile error\r\nBefehl beendet (Exit 1): npm run build\r\n');
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution' } }) + '\n').display)
      .toBe('Befehl beendet (Exit-Code unbekannt)\r\n');
  });

  it('begins every line of an answer and of a command output at the left edge of the terminal', () => {
    const output = new CodexJsonlOutput();
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'New\nThe bridge stands.\r\n- made of wood' } }) + '\n').display)
      .toBe('New\r\nThe bridge stands.\r\n- made of wood\r\n');
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'ls', aggregated_output: 'one\ntwo\n', exit_code: 0 } }) + '\n').display)
      .toBe('one\r\ntwo\r\nBefehl beendet (Exit 0): ls\r\n');
  });

  it('reports tool activity and its actual result without displaying arguments or result payloads', () => {
    const output = new CodexJsonlOutput();
    const mcp = { type: 'mcp_tool_call', server: 'trello', tool: 'get_card', arguments: { token: 'PRIVATE' }, result: { content: ['SECRET'] }, status: 'completed' };
    expect(output.feed(JSON.stringify({ type: 'item.started', item: mcp }) + '\n').display)
      .toBe('MCP-Aufruf gestartet: trello/get_card\r\n');
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: mcp }) + '\n').display)
      .toBe('MCP-Aufruf beendet: trello/get_card\r\n');
    const failed = { ...mcp, status: 'failed', error: { message: 'PRIVATE FAILURE' } };
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: failed }) + '\n').display)
      .toBe('MCP-Aufruf fehlgeschlagen: trello/get_card\r\n');
    const search = { type: 'web_search', query: 'official release notes', results: ['SECRET RESULT'], status: 'completed' };
    expect(output.feed(JSON.stringify({ type: 'item.started', item: search }) + '\n').display)
      .toBe('Websuche gestartet: official release notes\r\n');
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: search }) + '\n').display)
      .toBe('Websuche beendet.\r\n');
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: { ...search, status: 'failed' } }) + '\n').display)
      .toBe('Websuche fehlgeschlagen.\r\n');
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: { type: 'web_search', query: 'unknown' } }) + '\n').display)
      .toBe('Websuche mit unklarem Ergebnis.\r\n');
    const collab = { type: 'collab_tool_call', tool: 'spawn_agent', prompt: 'PRIVATE PROMPT', status: 'completed' };
    expect(output.feed(JSON.stringify({ type: 'item.started', item: collab }) + '\n').display)
      .toBe('Agentenkoordination gestartet: spawn_agent\r\n');
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: collab }) + '\n').display)
      .toBe('Agentenkoordination beendet: spawn_agent\r\n');
  });

  it('distinguishes a failed patch and nonfatal item error from successful work', () => {
    const output = new CodexJsonlOutput();
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: { type: 'file_change', status: 'failed', changes: [{ path: 'src/app.ts' }] } }) + '\n').display)
      .toBe('Dateiänderung fehlgeschlagen: src/app.ts.\r\n');
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'src/app.ts' }] } }) + '\n').display)
      .toBe('Dateiänderung mit unklarem Ergebnis: src/app.ts.\r\n');
    expect(output.feed(JSON.stringify({ type: 'item.completed', item: { type: 'error', message: 'Tool unavailable', private: 'SECRET' } }) + '\n').display)
      .toBe('Codex-Hinweis: Tool unavailable\r\n');
    expect(output.feed(JSON.stringify({ type: 'item.updated', item: { type: 'mcp_tool_call', arguments: 'SECRET' } }) + '\n').display)
      .toBe('');
  });

  it('keeps tool labels on one line even if an event contains terminal controls', () => {
    const output = new CodexJsonlOutput();
    const event = { type: 'item.started', item: { type: 'mcp_tool_call', server: 'server\nFake success', tool: 'tool\r\x1b[2J' } };
    const text = output.feed(JSON.stringify(event) + '\n').display;
    expect(text).toBe('MCP-Aufruf gestartet: server Fake success/tool\r\n');
    expect(text.match(/\r\n/g)).toHaveLength(1);
  });

  it('does not expose a huge unfinished machine event', () => {
    const output = new CodexJsonlOutput();
    const result = output.feed('{"type":"item.updated","private":"' + 'secret'.repeat(11_000));
    expect(result.display).toContain('wegen ihrer Länge verworfen');
    expect(result.display).not.toContain('secret');
    expect(output.feed('more-private-data')).toEqual({ display: '', threadId: null });
    const next = output.feed('last-private-data"}\n{"type":"turn.completed"}\n');
    expect(next.display).toBe('Codex-Durchlauf beendet.\r\n');
    expect(next.display).not.toContain('private-data');
  });

  it('discards a complete oversized JSONL event before processing the next line', () => {
    const output = new CodexJsonlOutput();
    const result = output.feed('{"type":"item.updated","private":"' + 'secret'.repeat(11_000)
      + '"}\n{"type":"turn.started"}\n');
    expect(result.display).toContain('wegen ihrer Länge verworfen');
    expect(result.display).toContain('Codex bearbeitet den Auftrag.');
    expect(result.display).not.toContain('secret');
  });

  it('does not expose malformed JSON-like events, but preserves plain CLI diagnostics', () => {
    const output = new CodexJsonlOutput();
    const malformed = output.feed('{"type":"item.updated","private":"secret"\n');
    expect(malformed.display).toContain('unlesbares JSONL-Ereignis');
    expect(malformed.display).not.toContain('secret');
    expect(output.feed('["secret"]\n').display).not.toContain('secret');
    expect(output.feed('"secret"\n').display).not.toContain('secret');
    expect(output.feed('[WARN] Login expired\n').display).toContain('Login expired');
    expect(output.feed('warning: CLI is temporarily offline\n').display).toContain('temporarily offline');
  });

  it('flushes an unfinished oversized event without displaying its later tail', () => {
    const output = new CodexJsonlOutput();
    output.feed('{"type":"item.updated","private":"' + 'secret'.repeat(11_000));
    expect(output.flush()).toEqual({ display: '', threadId: null });
    expect(output.feed('{"type":"turn.completed"}\n').display).toContain('Codex-Durchlauf beendet.');
  });

  it('keeps readable Codex failures without dumping machine-only JSON', () => {
    const output = new CodexJsonlOutput();
    expect(output.feed('{"type":"turn.failed","error":{"message":"Model unavailable"},"private":"data"}\n').display)
      .toBe('Codex-Fehler: Model unavailable\r\n');
    expect(output.feed('{"type":"error","message":"","error":{"message":"Login expired"}}\n').display)
      .toBe('Codex-Fehler: Login expired\r\n');
    const missing = output.feed('{"type":"turn.failed","private":"machine-only-data"}\n').display;
    expect(missing).toBe('Codex-Fehler: Keine lesbare Fehlermeldung vorhanden.\r\n');
    expect(missing).not.toContain('machine-only-data');
  });
});

it.each(['declined', 'rejected', 'failed'])('does not lose an unresolved %s write when events roll over', status => {
  const decoder = new CodexJsonlOutput();
  const patch = (path: string, value: string) => decoder.feed(JSON.stringify({ type: 'item.completed',
    item: { type: 'file_change', status: value, changes: [{ path }] } }) + '\n');
  patch('blocked.txt', status);
  for (let i = 0; i < 120; i++) patch('other.txt', 'completed');
  expect(JSON.stringify(decoder.drainEvents())).not.toContain('blocked.txt');
  expect(decoder.incompleteFileChange()).toBe(true);
  patch('blocked.txt', 'completed');
  expect(decoder.incompleteFileChange()).toBe(false);
});

it('does not infer success for a failed patch without a target, or failure from discussion alone', () => {
  const decoder = new CodexJsonlOutput();
  decoder.feed('{"type":"item.completed","item":{"type":"agent_message","text":"file_change failed"}}\n');
  expect(decoder.incompleteFileChange()).toBe(false);
  decoder.feed('{"type":"item.failed","item":{"type":"file_change"}}\n');
  expect(decoder.incompleteFileChange()).toBe(true);
});

describe('the command Codex waits for', () => {
  const event = (type: string, id: string, command: string, more: object = {}) => JSON.stringify({ type, item: { id, type: 'command_execution', command, ...more } }) + '\n';
  const after = (...lines: string[]) => { const output = new CodexJsonlOutput(); output.feed(lines.join('')); return output.openCommand()?.command ?? null; };
  it('is open from its start until it has ended', () => {
    expect(after()).toBeNull();
    expect(after(event('item.started', '1', 'npm run dev'))).toBe('npm run dev');
    expect(after(event('item.started', '1', 'npm run dev'), event('item.started', '2', 'npm test'), event('item.completed', '2', 'npm test', { exit_code: 0 }))).toBe('npm run dev');
    expect(after(event('item.started', '1', 'npm run dev'), event('item.completed', '1', 'npm run dev', { exit_code: 1 }))).toBeNull();
  });
  it('is not claimed once a part of the stream is missing', () => {
    expect(after(event('item.started', '1', 'npm run dev'), '{"type":"item.comp\n')).toBeNull();
  });
});
