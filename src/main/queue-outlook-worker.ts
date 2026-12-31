import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import type { QueueOutlook } from '../shared/queue-cards';
import { onePerProject } from './one-per-project';
import { queueOutlook } from './queue-outlook';
import { StudioStore } from './store';

interface Question { id: number; file: string; projectId: string }
type Answer = { id: number; outlook: QueueOutlook } | { id: number; message: string };

/** The database is open only for the answer, so this thread never stands in the way of closing or replacing it. */
function answer({ id, file, projectId }: Question): Answer {
  try {
    const store = new StudioStore(file, 'attached-worker');
    try { return { id, outlook: queueOutlook(store, projectId) }; } finally { store.close(); }
  } catch (error) { return { id, message: error instanceof Error ? error.message : String(error) }; }
}

if (!isMainThread && workerData?.type === 'branchloom-queue-outlook')
  parentPort!.on('message', (question: Question) => parentPort!.postMessage(answer(question)));

const REST_MS = 60_000;
interface Helper { worker: Worker; open: Map<number, { answered: (outlook: QueueOutlook) => void; refused: (error: Error) => void }>; rest?: ReturnType<typeof setTimeout> }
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
    if ('outlook' in reply) question?.answered(reply.outlook); else question?.refused(new Error(reply.message));
    // Nobody looks at the queue any more, so its memory is free again.
    if (!open.size) mine.rest = setTimeout(() => { if (helper === mine) helper = undefined; void worker.terminate(); }, REST_MS).unref();
  });
  worker.on('error', ended);
  worker.on('exit', () => ended(new Error('Die Vorschau der Automatik wurde unterbrochen. Versuch es noch einmal.')));
  worker.unref();
  return helper = mine;
}

/** Git is asked about every card that waits. That takes a moment, and meanwhile the app has to answer clicks. */
export const queueOutlookBeside = onePerProject((store: StudioStore, projectId: string) => new Promise<QueueOutlook>((answered, refused) => {
  const { worker, open, rest } = helperThread(), id = ++asked;
  clearTimeout(rest);
  open.set(id, { answered, refused });
  worker.postMessage({ id, file: store.db.name, projectId } satisfies Question);
}));
