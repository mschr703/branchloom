import type { ReactNode } from 'react';

/** Admins already see the requests in the overview. Members see their own list directly. */
export function TeamRequestGroup({ title, count, canDecide, refresh, children }: {
  title: string; count: number; canDecide: boolean; refresh?: ReactNode; children: ReactNode;
}) {
  if (!canDecide || !count) return <>
    <header><h3>{title}</h3>{refresh}</header>
    {children}
  </>;
  return <div className="team-request-group">
    <details>
      <summary><h3>{title} ({count})</h3></summary>
      {children}
    </details>
    {refresh}
  </div>;
}

/** Reveal the list before focusing, without opening a preview or submitting a decision. */
export function focusTeamRequest(row: HTMLElement) {
  const group = row.closest<HTMLDetailsElement>('.team-request-group > details');
  if (group) group.open = true;
  row.focus({ preventScroll: true });
  row.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
}
