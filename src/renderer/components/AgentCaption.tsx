import type { AgentCaption as Caption } from '../agent-caption';
import { AgentIdentity } from './AgentIdentity';

export function AgentCaption({ caption }: { caption: Caption }) {
  return <>{caption.before}<AgentIdentity {...caption.identity} />{caption.after}</>;
}
