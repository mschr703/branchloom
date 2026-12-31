import { isTeamSilence } from '../shared/team-outage';

/** How long paid work keeps asking a team server that does not answer. After that its result is lost. */
const patience = 5 * 60_000;

/** Asks again while nobody answers. A refusal is an answer and ends the work at once. Without a signal nobody can stop the work. */
export async function patiently<Answer>(ask: () => Promise<Answer>, signal?: AbortSignal, silent: (reason: unknown) => boolean = isTeamSilence): Promise<Answer> {
  for (const end = Date.now() + patience;;) {
    try { return await ask(); }
    catch (reason) { if (!silent(reason) || signal?.aborted || Date.now() >= end) throw reason; }
    await new Promise<void>(resolve => {
      const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
      const timer = setTimeout(done, 4_000);
      signal?.addEventListener('abort', done, { once: true });
    });
  }
}
