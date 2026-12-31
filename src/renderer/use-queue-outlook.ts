import { useEffect, useRef, useState } from 'react';
import type { QueueOutlook, QueueWidth } from '../shared/queue-cards';
import type { ProjectSnapshot } from '../shared/types';

/** While agents write, the board is new every second. Each answer costs Git several processes. */
const PAUSE_MS = 2_000;

/** What the queue does next, for an open window. One question at a time. Whatever changes meanwhile is asked about once more afterwards. */
export function useQueueOutlook(snapshot: ProjectSnapshot, wanted = true): { outlook: QueueOutlook | null; error: string } | undefined {
  const projectId = snapshot.project.id;
  const [answer, setAnswer] = useState<{ projectId: string; outlook: QueueOutlook | null; error: string }>();
  const ask = useRef<() => void>(undefined);
  useEffect(() => {
    if (!wanted) return;
    let open = true, busy = false, again = false, started = -PAUSE_MS, timer: number | undefined;
    const start = () => {
      timer = undefined; busy = true; again = false; started = performance.now();
      const done = (outlook: QueueOutlook | null, error: string) => {
        if (!open) return;
        busy = false;
        setAnswer({ projectId, outlook, error });
        if (again) ask.current?.();
      };
      void window.studio.queueOutlook(projectId).then(outlook => done(outlook, ''), (error: unknown) => done(null, error instanceof Error ? error.message : String(error)));
    };
    ask.current = () => {
      if (busy) again = true;
      else if (timer === undefined) {
        const wait = started + PAUSE_MS - performance.now();
        if (wait > 0) timer = window.setTimeout(start, wait); else start();
      }
    };
    return () => { open = false; window.clearTimeout(timer); ask.current = undefined; };
  }, [projectId, wanted]);
  useEffect(() => ask.current?.(), [snapshot, projectId, wanted]);
  return wanted && answer?.projectId === projectId ? answer : undefined;
}

/** The board only needs to know how many cards run at once. */
export function useQueueWidth(snapshot: ProjectSnapshot, wanted: boolean): QueueWidth | undefined {
  const projectId = snapshot.project.id;
  const [answer, setAnswer] = useState<{ projectId: string; width: QueueWidth }>();
  useEffect(() => {
    if (!wanted) return;
    let open = true;
    void window.studio.queueWidth(projectId).then(width => { if (open) setAnswer(known => known?.projectId === projectId && JSON.stringify(known.width) === JSON.stringify(width) ? known : { projectId, width }); }, () => undefined);
    return () => { open = false; };
  }, [snapshot, projectId, wanted]);
  return answer?.projectId === projectId ? answer.width : undefined;
}
