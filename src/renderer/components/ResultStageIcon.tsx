import { Ban, Check, CircleAlert, CircleDashed, CircleDot, FolderGit2, Gamepad2, GitMerge, Minus, CircleStop } from 'lucide-react';
import type { ResultStage } from '../result-review';

const icons: Record<ResultStage, typeof Check> = {
  review: CircleDot, queued: CircleDashed, ready: CircleDot, blocked: Ban, integrating: CircleDashed, checkFailed: CircleAlert, failed: CircleAlert,
  stopped: CircleStop, adopted: GitMerge, closed: Check, local: FolderGit2, game: Gamepad2, unchanged: Minus, ended: Check,
};

export function ResultStageIcon({ stage }: { stage: ResultStage }) {
  const Icon = icons[stage];
  return <Icon size={16} aria-hidden data-stage={stage} />;
}
