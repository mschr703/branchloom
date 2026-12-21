import type { LiveScope, LiveState } from './team-live-preview';
import type { JointScope } from './team-joint-result';

export type PreviewTarget = LiveScope & { hosted?: boolean };
export type FrameSource =
  | { kind: 'window'; id: string; commit: string }
  | { kind: 'checkout'; commit: string; page: string; viewport: 'mobile' | 'desktop' }
  | { kind: 'joint'; group: JointScope; fingerprint: string; commit: string; page: string; viewport: 'mobile' | 'desktop' };
export type LiveRequest = { target: PreviewTarget } & (
  | { action: 'read'; knownFrameId?: string }
  | { action: 'stop'; streamId: string }
  | { action: 'start'; confirmed: true; source: FrameSource }
  | { action: 'tick'; streamId: string; source: FrameSource }
);
export interface DevicePage {
  source: Extract<FrameSource, { kind: 'checkout' }>;
  pages: string[];
  image: string;
}
export interface DevicePageRequest {
  target: PreviewTarget;
  source?: DevicePage['source'];
}
export interface PreviewStatus extends LiveState {
  presenting: boolean;
}
