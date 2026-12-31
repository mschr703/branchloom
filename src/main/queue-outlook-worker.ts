import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import type { QueueOutlook } from '../shared/queue-cards';
import type { QueueStartReview } from '../shared/queue-start-review';
import type { DeviceRunOverview } from '../shared/device-runs';
import { deviceRunOverview, queueHead, queuesToAsk, type QueueHead } from './device-run-overview';
import { onePerProject } from './one-per-project';
import { queueOutlook } from './queue-outlook';
import { queueStartPreview, type QueueStartInput } from './queue-start-review';
import { StudioStore } from './store';

/** With `start` it asks what a person sees before a start, with `head` only for the next card, otherwise how the queue goes on. */
interface Question { id: number; file: string; projectId: string; start?: QueueStartInput; head?: true }
type Answer = { id: number; found: QueueOutlook | QueueStartReview | QueueHead | null } | { id: number; message: string };

/** The database is open only for the answer, so this thread never stands in the way of closing or replacing it. */
function answer({ id, file, projectId, start, head }: Question): Answer {
  try {
    const store = new StudioStore(file, 'attached-worker');
    try { return { id, found: start ? queueStartPreview(store, start) : head ? queueHead(store, projectId) : queueOutlook(store, projectId) }; } finally { store.close(); }
  } catch (error) { return { id, message: error instanceof Error ? error.message : String(error) }; }
}

if (!isMainThread && workerData?.type === 'branchloom-queue-outlook')
  parentPort!.on('message', (question: Question) => parentPort!.postMessage(answer(question)));

const REST_MS = 60_000;
interface Helper { worker: Worker; open: Map<number, { answered: (found: never) => void; refused: (error: Error) => void }>; rest?: ReturnType<typeof setTimeout> }
let helper: Helper | undefined, asked = 0;

function helperThread(): Helper {
  if (helper) return helper;
  const worker = new Worker(__filename, { workerData: { type: 'branchloom-queue-outlook' } }), open: Helper['open'] = new Map(), mine: Helper = { worker, open };
  const ended = (error: Error) => {
    if (helper === mine) helper = undefined;
    clearTimeout(mine.rest);
    for (const { refused } of open.values()) refused(error);
    open.clear();
  };
  worker.on('message', (reply: Answer) => {
    const question = open.get(reply.id);
    open.delete(reply.id);
    if ('found' in reply) question?.answered(reply.found as never); else question?.refused(new Error(reply.message));
    // Nobody looks at the queue any more, so its memory is free again.
    if (!open.size) mine.rest = setTimeout(() => { if (helper === mine) helper = undefined; void worker.terminate(); }, REST_MS).unref();
  });
  worker.on('error', ended);
  worker.on('exit', () => ended(new Error('Die Vorschau der Automatik wurde unterbrochen. Versuch es noch einmal.')));
  worker.unref();
  return helper = mine;
}

/** Git is asked about every card that waits. That takes a moment, and meanwhile the app has to answer clicks. */
const beside = <Found>(store: StudioStore, about: Omit<Question, 'id' | 'file'>) => new Promise<Found>((answered, refused) => {
  const { worker, open, rest } = helperThread(), id = ++asked;
  clearTimeout(rest);
  open.set(id, { answered, refused });
  worker.postMessage({ id, file: store.db.name, ...about } satisfies Question);
});
export const queueOutlookBeside = onePerProject((store: StudioStore, projectId: string) => beside<QueueOutlook>(store, { projectId }));
export const queueStartPreviewBeside = (store: StudioStore, start: QueueStartInput) => beside<QueueStartReview>(store, { projectId: start.projectId, start });
const queueHeadBeside = onePerProject((store: StudioStore, projectId: string) => beside<QueueHead | null>(store, { projectId, head: true }));

/** The display asks for all runs every few seconds. So nobody waits for Git in between, however many cards a queue has. */
export async function deviceRunOverviewBeside(store: StudioStore): Promise<DeviceRunOverview> {
  const heads = await Promise.all(queuesToAsk(store).map(async id => [id, await queueHeadBeside(store, id)] as const));
  return deviceRunOverview(store, new Map(heads));
}
