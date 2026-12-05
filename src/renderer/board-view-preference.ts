export type BoardLayout = 'kanban' | 'table';
export type BoardTableSort = 'board' | 'due';

export function boardPreferenceStorage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage; }
  catch { return null; }
}

const layoutKey = (projectId: string) => `branchloom:board-layout:v1:${encodeURIComponent(projectId)}`;
const groupingKey = (projectId: string) => `branchloom:board-grouping:v1:${encodeURIComponent(projectId)}`;
const tableSortKey = (projectId: string) => `branchloom:board-table-sort:v1:${encodeURIComponent(projectId)}`;

/** Local app profile preference; it never changes the shared project board. */
export function readBoardLayout(storage: Pick<Storage, 'getItem'> | null, projectId: string): BoardLayout {
  try { return storage?.getItem(layoutKey(projectId)) === 'table' ? 'table' : 'kanban'; }
  catch { return 'kanban'; }
}

export function readBoardGrouping(storage: Pick<Storage, 'getItem'> | null, projectId: string): 'area' | 'stage' {
  try { return storage?.getItem(groupingKey(projectId)) === 'stage' ? 'stage' : 'area'; }
  catch { return 'area'; }
}

export function readBoardTableSort(storage: Pick<Storage, 'getItem'> | null, projectId: string): BoardTableSort {
  try { return storage?.getItem(tableSortKey(projectId)) === 'due' ? 'due' : 'board'; }
  catch { return 'board'; }
}

export function saveBoardLayout(storage: Pick<Storage, 'setItem'> | null, projectId: string, layout: BoardLayout): void {
  try { storage?.setItem(layoutKey(projectId), layout); } catch { /* The current session still keeps the choice. */ }
}

export function saveBoardGrouping(storage: Pick<Storage, 'setItem'> | null, projectId: string, grouping: 'area' | 'stage'): void {
  try { storage?.setItem(groupingKey(projectId), grouping); } catch { /* The current session still keeps the choice. */ }
}

export function saveBoardTableSort(storage: Pick<Storage, 'setItem'> | null, projectId: string, sortBy: BoardTableSort): void {
  try { storage?.setItem(tableSortKey(projectId), sortBy); } catch { /* The current session still keeps the choice. */ }
}
