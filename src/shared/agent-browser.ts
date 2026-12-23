/** What a card agent may do beyond reading. Each one is off until the person turns it on for exactly this address. */
export interface AgentBrowserRights {
  navigate: boolean;
  reload: boolean;
  click: boolean;
  type: boolean;
  /** Further exact origins the page may load from. Empty means: this device and this address only. */
  targets: string[];
}
export const NO_BROWSER_RIGHTS: Readonly<AgentBrowserRights> = Object.freeze({ navigate: false, reload: false, click: false, type: false, targets: [] });
export const BROWSER_STEP_RIGHTS = ['navigate', 'reload', 'click', 'type'] as const;
export type BrowserStepRight = typeof BROWSER_STEP_RIGHTS[number];

export interface AgentBrowserPolicy {
  projectId: string;
  /** Reading. Without it none of the rights count. */
  enabled: boolean;
  origin: string;
  /** Left out when saving means: none. */
  rights?: AgentBrowserRights;
}

export interface AgentBrowserPage {
  url: string;
  title: string;
  text: string;
  readAt: string;
  truncated: boolean;
}

/** One thing on the page the agent can name by its number. `locked` ones stay with the person. */
export interface AgentBrowserElement { n: number; kind: string; name: string; value?: string; options?: string[]; checked?: boolean; locked?: 'password' | 'file' }
export interface AgentBrowserLivePage extends AgentBrowserPage {
  /** Belongs to exactly this view. A step that names an older one is refused. */
  state: string;
  elements: AgentBrowserElement[];
  /** Says what the page wanted to do and was not allowed to. */
  blocked: string[];
}
export type AgentBrowserStep =
  /** Starts over with an empty page. That is what reading allows already. The others keep the page and what happened on it. */
  | { action: 'open'; path: string }
  | { action: 'navigate'; path: string }
  | { action: 'reload' }
  | { action: 'click'; state: string; element: number }
  | { action: 'type'; state: string; element: number; text: string };

/** A step that was really asked for. Typed text is never part of it, only how long it was. */
export interface AgentBrowserStepRecord { id: number; sessionId: string; at: string; action: AgentBrowserStep['action']; path: string; name: string; typed: number | null; /** `held`: the step happened, but the page was not allowed to go on to where it led. */ outcome: 'done' | 'held' | 'refused' | 'failed' }
