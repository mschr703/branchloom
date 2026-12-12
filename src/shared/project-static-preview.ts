export interface ProjectStaticPreview {
  id: string;
  projectId: string;
  head: string;
  createdAt: string;
  stoppedAt: string | null;
  state: 'live' | 'stopped' | 'head-changed' | 'app-restarted';
  fileCount: number;
  manifestSha256: string;
  /** Static HTML/CSS/images/fonts only. JavaScript and external requests are disabled. */
  kind: 'static-no-script';
}

export interface ProjectStaticPreviewAvailability {
  head: string | null;
  available: boolean;
  reason: string | null;
}
