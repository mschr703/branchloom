import type { TeamBoardWatchEvent, TeamBoardWatchInput } from '../shared/team-board-watch';

const WATCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** The host sends a line every three seconds. Three missing lines mean the connection is dead. */
const SILENCE_MS = 10_000;
const MAX_FRAME = 32_000;

/** The host answered, but offers no such connection right now. Polling continues and a new attempt can wait. */
class BoardStreamRefused extends Error {}

type StreamEvent = 'connected' | 'changed';
type Stream = (input: TeamBoardWatchInput, onEvent: (event: StreamEvent) => void, signal: AbortSignal) => Promise<void>;

/** Resolves only after the caller stopped it. Every other end is an error, so the caller can connect again. */
export async function readBoardStream(open: (signal: AbortSignal) => Promise<Response>,
  onEvent: (event: StreamEvent) => void, signal: AbortSignal, silenceMs = SILENCE_MS): Promise<void> {
  const silence = new AbortController();
  let timer = setTimeout(() => silence.abort(), silenceMs);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await open(AbortSignal.any([signal, silence.signal]));
    if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
      await response.body?.cancel();
      // A gateway reports 5xx while the host restarts. That is an interruption, not a refusal.
      if (response.status < 500) throw new BoardStreamRefused('Coordinator refused the board stream.');
      throw new Error('Coordinator board stream closed.');
    }
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      clearTimeout(timer);
      timer = setTimeout(() => silence.abort(), silenceMs);
      text += decoder.decode(item.value, { stream: true });
      for (let end = text.indexOf('\n\n'); end >= 0; end = text.indexOf('\n\n')) {
        const type = /^event: (.+)$/m.exec(text.slice(0, end))?.[1];
        text = text.slice(end + 2);
        // Only a line that really arrived proves a live connection. A proxy may hold everything back.
        if (type === 'ready') onEvent('connected');
        else if (type === 'board') onEvent('changed');
      }
      if (text.length > MAX_FRAME) break;
    }
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof BoardStreamRefused) throw error;
    throw new Error('Coordinator board stream closed.', { cause: error });
  } finally {
    clearTimeout(timer);
    await reader?.cancel().catch(() => undefined);
  }
  if (!signal.aborted) throw new Error('Coordinator board stream closed.');
}

/** Keeps one connection per open board and tells its window when polling has to take over. */
export class TeamBoardWatches {
  private readonly active = new Map<string, AbortController>();

  constructor(private readonly stream: Stream, private readonly send: (event: TeamBoardWatchEvent) => void,
    private readonly retry = { lost: 2_000, refused: 60_000 }) {}

  start(input: TeamBoardWatchInput): void {
    if (!input || typeof input.watchId !== 'string' || !WATCH_ID.test(input.watchId) ||
      this.active.has(input.watchId) || this.active.size >= 20) throw new Error('Invalid team board watch.');
    const controller = new AbortController();
    this.active.set(input.watchId, controller);
    void this.run(input, controller.signal);
  }

  stop(watchId: string): void {
    this.active.get(watchId)?.abort();
    this.active.delete(watchId);
  }

  stopAll(): void {
    for (const watchId of [...this.active.keys()]) this.stop(watchId);
  }

  private async run(input: TeamBoardWatchInput, signal: AbortSignal): Promise<void> {
    const { watchId } = input;
    let told = false;
    while (!signal.aborted) {
      let wait = this.retry.lost;
      try {
        await this.stream(input, (type) => {
          if (signal.aborted) return;
          told = false;
          this.send({ watchId, type });
        }, signal);
      } catch (error) { if (error instanceof BoardStreamRefused) wait = this.retry.refused; }
      if (signal.aborted) return;
      if (!told) this.send({ watchId, type: 'disconnected' });
      told = true;
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
        const timer = setTimeout(done, wait);
        signal.addEventListener('abort', done, { once: true });
      });
    }
  }
}
