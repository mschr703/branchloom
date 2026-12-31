const PLACE = 'branchloom.task-plan.v1:', MOST = 6;

type Kept = { source: string; message: string; focus: string; columnId: string; sources: unknown[]; plan?: { tasks: unknown[] } };

/** A key begins with the project, the workspace and the member it belongs to. */
const ownProject = (key: string) => !(JSON.parse(JSON.parse(key)[0]) as unknown[])[1];
const usable = (draft?: Kept) => !!draft && [draft.source, draft.message, draft.focus, draft.columnId].every(text => typeof text === 'string')
  && Array.isArray(draft.sources) && (!draft.plan || Array.isArray(draft.plan.tasks));

/**
 * Unfinished plans of this account. A model needs minutes for one, so in a project of one's own it also outlives the app.
 * What is meant for a team stays in this window.
 */
export class PlanDrafts<T extends Kept> extends Map<string, T> {
  private timer?: number;
  private readonly changed = new Set<string>();

  constructor() {
    super();
    try { for (const { key, draft } of this.saved()) if (ownProject(key) && usable(draft)) super.set(key, draft!); }
    catch { /* Then there is nothing to go on with. */ }
    if (typeof window !== 'undefined') window.addEventListener('pagehide', () => this.write());
  }

  override set(key: string, draft: T) { super.set(key, draft); this.later(key); return this; }
  override delete(key: string) { const had = super.delete(key); if (had) this.later(key); return had; }

  /** Every letter changes a draft. */
  private later(key: string) {
    if (!ownProject(key)) return;
    this.changed.add(key);
    window.clearTimeout(this.timer); this.timer = window.setTimeout(() => this.write(), 400);
  }

  private saved(): { key: string; at: number; draft?: T }[] {
    try {
      return Object.keys(localStorage).filter(name => name.startsWith(PLACE)).map(name => {
        try { return { key: name.slice(PLACE.length), at: 0, ...JSON.parse(localStorage.getItem(name)!) as { at?: number; draft: T } }; }
        catch { return { key: name.slice(PLACE.length), at: 0 }; }
      }).sort((one, other) => one.at - other.at);
    } catch { return []; }
  }

  private write() {
    window.clearTimeout(this.timer);
    try {
      for (const key of this.changed) {
        const draft = this.get(key);
        if (draft && (draft.plan || draft.message.trim())) localStorage.setItem(PLACE + key, JSON.stringify({ at: Date.now(), draft }));
        else localStorage.removeItem(PLACE + key);
      }
      for (const { key } of this.saved().slice(0, -MOST)) localStorage.removeItem(PLACE + key);
    } catch { /* It then holds until the window is closed. */ }
    this.changed.clear();
  }
}
