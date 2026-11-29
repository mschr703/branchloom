import { describe, expect, it } from 'vitest';
import { CodexJsonlOutput } from '../../src/main/codex-jsonl';

describe('Codex JSONL output', () => {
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
    expect(output.feed('{"type":"item.completed","item":{"type":"file_change","changes":[{"path":"src/app.ts"}]}}\n').display).toBe('Dateiänderung gemeldet: src/app.ts.\r\n');
    expect(output.feed('{"type":"unknown.future.event","private":"data"}\n').display).toBe('');
    expect(output.feed('{"type":"turn.completed","usage":{"input_tokens":20}}\n').display).toBe('Codex-Durchlauf beendet.\r\n');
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
