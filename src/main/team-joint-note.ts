import { checkedCoordinationText } from './team-coordination';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { JOINT_NOTE_LIMIT } from '../shared/team-joint-project';

/** Run on the device before sending any text and on the coordinator before storage. */
export function mentionsJointFile(text: string, paths: readonly string[]): boolean {
  const words = text.normalize('NFKC').toLowerCase();
  return paths.some(path => {
    const name = path.normalize('NFKC').toLowerCase();
    const file = name.slice(name.lastIndexOf('/') + 1);
    return name.includes('.') && (words.includes(name) || (file.includes('.') && words.includes(file)));
  });
}

export function safeJointNote(text: unknown): text is string {
  try {
    return typeof text === 'string' && checkedCoordinationText(text, JOINT_NOTE_LIMIT) === text &&
      !suspiciousTeamPlanText(text) && !/[\\/]|%[0-9a-f]{2}|\S+@\S+|\b(?:data|file):/iu.test(text.normalize('NFKC'));
  } catch { return false; }
}
