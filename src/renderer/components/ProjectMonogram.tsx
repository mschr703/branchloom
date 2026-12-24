import type { ProjectMark } from '../project-marks';
import { Portrait } from './TeamProfile';
import './team-project-profile.css';

export const projectMonogram = (name?: string) => Array.from(name?.trim() ?? '')[0]?.toLocaleUpperCase() ?? '·';

/** The same mark in the switcher and its list, so that a project is recognizable at a glance. */
export function ProjectMonogram({ name, mark }: { name?: string; mark?: ProjectMark | null }) {
  return <span className="project-monogram" aria-hidden="true"
    data-color={mark && !mark.picture && mark.color !== 'none' ? mark.color : undefined}>
    {mark?.picture ? <Portrait value={mark.picture} /> : projectMonogram(name)}
  </span>;
}
