export type OfflineAction = { kind: 'toggle'; index: number } | { kind: 'up' | 'down' };
export const maxOfflineDemoSteps = 5;
export interface OfflineDemo {
  state: 'recording' | 'matched';
  startY: number;
  steps: ({ kind: 'up' | 'down'; y: number } | { kind: 'toggle'; index: number; open: boolean; y: number })[];
}
export interface BrowserRun {
  projectId: string;
  sessionId: string;
  agentId: string;
  cardId: string;
  revision: number;
  previewId: string;
}
export type BrowserOwner = 'review' | 'agent' | 'user' | 'pending' | 'fetched' | 'closed';
export interface BrowserReceipt {
  sessionId: string;
  cardId: string;
  previewId: string;
  cardRevision: number;
  scrollY: number;
  opened: number[];
  handoffId: string;
  state: 'pending' | 'fetched' | 'acknowledged' | 'cancelled' | 'expired';
  createdAt: string;
  stateHash: string;
  noteHash: string;
}
export type SavedBrowserReceipt = BrowserReceipt & { fetchedAt: string | null; updatedAt: string };
export interface OfflineView {
  owner: BrowserOwner;
  revision: number;
  expires: number;
  stepsLeft: number;
  page: { y: number; height: number; total: number; sections: { index: number; label: string; open: boolean; visible: boolean }[] };
  proposal: { id: string; action: OfflineAction } | null;
  /** Visible only to the person controlling this copy. Never included in the agent protocol. */
  demo?: OfflineDemo;
}
type Scope = Pick<BrowserRun, 'cardId' | 'sessionId'>;
type Instance = Scope & { instanceId: string };
export type PreviewImageRequest = Instance & { revision: number };
export type PreviewCommand =
  | (Scope & { op: 'status' })
  | (Instance & { op: 'prepare'; previewId: string; confirmed: true })
  | (Instance & { op: 'close' })
  | (PreviewImageRequest & { op: 'approve' | 'take'; confirmed: true })
  | (PreviewImageRequest & { op: 'demo-start' | 'demo-replay' | 'demo-discard'; confirmed: true })
  | (PreviewImageRequest & { op: 'decide'; proposalId: string; approved: boolean })
  | (PreviewImageRequest & { op: 'move'; action: OfflineAction })
  | (PreviewImageRequest & { op: 'return'; note: string; confirmed: true });
export interface PreviewStatus {
  available: boolean;
  previewId: string | null;
  origin: string | null;
  agentName: string | null;
  active: null | (OfflineView & { instanceId: string });
  receipt: SavedBrowserReceipt | null;
}
export interface PreviewLaunch { origin: string; previewId: string; approval: string }
