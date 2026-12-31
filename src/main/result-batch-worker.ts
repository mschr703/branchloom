import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import type { ResultBatchApproval, ResultBatchCard, ResultBatchComparison, ResultBatchPreview, ResultBatchReceipt, ResultTrial, ResultTrialApproval, ResultTurn, ResultTurnReceipt } from '../shared/result-batch';
import { StudioStore } from './store';
import { batchTerminalBoundary, observeWorkerTerminals } from './local-launch-observations';
import { exportTrialApp, integrateResultBatch, previewResultBatch, resultBatchCandidates, testResultBatch } from './result-batch';
import { adoptInTurn } from './result-turn';

type Request = { action: 'list'; projectId: string } |
  { action: 'app'; input: { projectId: string; id: string }; path: string } |
  { action: 'preview'; input: ResultBatchComparison } | { action: 'apply'; input: ResultBatchApproval } |
  { action: 'test'; input: ResultTrialApproval } | { action: 'turn'; input: ResultTurn };
type Value = ResultBatchPreview | ResultBatchCard[] | ResultBatchReceipt | ResultTrial | ResultTurnReceipt;
type Reply = { ok: true; value: Value } | { ok: false; message: string };

async function execute(file: string, request: Request, since: number): Promise<Value> {
  const store = new StudioStore(file, 'attached-worker');
  try {
    observeWorkerTerminals(store.db, since);
    switch (request.action) {
      case 'list': return resultBatchCandidates(store, request.projectId);
      case 'app': return exportTrialApp(store, request.input, request.path);
      case 'preview': return previewResultBatch(store, request.input);
      case 'test': return await testResultBatch(store, request.input);
      case 'apply': return await integrateResultBatch(store, request.input);
      case 'turn': return adoptInTurn(store, request.input);
    }
  } finally { store.close(); }
}

if (!isMainThread && workerData?.type === 'branchloom-batch') {
  void execute(workerData.file, workerData.request, workerData.since).then(
    value => parentPort!.postMessage({ ok: true, value } satisfies Reply),
    error => parentPort!.postMessage({ ok: false, message: error instanceof Error ? error.message : 'Git-Prüfung fehlgeschlagen.' } satisfies Reply),
  );
}

// Git validation uses synchronous subprocesses. Keep the desktop and team listener responsive
// while the worker holds its own connection to the already initialized project database.
const working = new Set<string>();
export function batchWorker(db: StudioStore, request: Request): Promise<Value> {
  const id = request.action === 'list' ? request.projectId : request.input.projectId;
  if (working.has(id) || working.size >= 2) throw Error('Eine Git-Prüfung läuft bereits. Warte kurz und versuche es erneut.');
  const since = batchTerminalBoundary(db.db, id);
  if (since === undefined) {
    if (request.action === 'list') return Promise.resolve([]);
    throw Error('Warte, bis die laufenden Arbeiten im Projekt beendet sind.');
  }
  working.add(id);
  return new Promise<Value>((resolve, reject) => {
    const worker = new Worker(__filename, {
      workerData: { type: 'branchloom-batch', file: db.db.name, request, since },
    });
    worker.once('message', (reply: Reply) => {
      if (reply.ok) resolve(reply.value);
      else reject(Error(reply.message));
    });
    worker.once('error', reject);
    worker.once('exit', () => reject(Error('Git-Prüfung unterbrochen. Prüfe vor dem nächsten Versuch den Projektstand.')));
  }).finally(() => working.delete(id));
}
