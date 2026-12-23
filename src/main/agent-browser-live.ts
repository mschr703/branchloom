import { randomBytes, randomUUID } from 'node:crypto';
import { BrowserWindow, session } from 'electron';
import type { AgentBrowserElement, AgentBrowserLivePage, AgentBrowserStep } from '../shared/agent-browser';
import { diagnosticSource } from './browser-policy';
import { pageMayAsk, pageMayGo, type LiveBrowser, type LiveRun } from './agent-browser-steps';

const WORLD = 1021;
const LOAD_TIMEOUT_MS = 15_000, ANSWER_TIMEOUT_MS = 5_000, IDLE_MS = 5 * 60_000, MAX_PAGES = 4;

/** Lists what a person could use right now and remembers it out of reach of the page. Fields that hold secrets are named, never read. */
const look = (state: string): string => `(() => {
  const short = (value, length) => String(value ?? '').replace(/\\s+/g, ' ').trim().slice(0, length);
  const shown = (element) => { const box = element.getBoundingClientRect(), style = getComputedStyle(element);
    return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && !element.matches(':disabled, [aria-disabled="true"]') && !element.closest('[inert]'); };
  const label = (element) => [...element.labels?.[0]?.childNodes ?? []].filter((part) => !part.contains(element)).map((part) => part.textContent).join(' ').trim();
  const kind = (element) => { const tag = element.localName; return element.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'input' ? element.type : element.isContentEditable ? 'text' : tag); };
  const name = (element) => { const by = element.getAttribute('aria-labelledby'), named = by && by.split(/\\s+/).map((id) => document.getElementById(id)?.innerText).join(' ');
    const field = /^(input|textarea|select)$/.test(element.localName), button = /^(button|submit|reset)$/.test(element.type);
    return short(element.getAttribute('aria-label') || named || (field ? label(element) || (button ? element.value : '') || element.placeholder || element.name : element.innerText || element.querySelector('img')?.alt) || element.title, 80); };
  const elements = [...document.querySelectorAll('a[href], button, input:not([type="hidden"]), textarea, select, summary, [contenteditable=""], [contenteditable="true"], [role="button"], [role="link"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [role="menuitem"], [role="option"], [role="combobox"]')].filter(shown).slice(0, 80);
  globalThis.__branchloomAgentSteps = { state: ${JSON.stringify(state)}, elements };
  const text = document.body?.innerText || '';
  return { title: short(document.title, 300), text: text.slice(0, 12000), truncated: text.length > 12000, elements: elements.map((element, n) => {
    const item = { n, kind: kind(element), name: name(element) }, type = element.localName === 'input' ? element.type : '';
    if (type === 'password' || type === 'file') return { ...item, locked: type };
    if (type === 'checkbox' || type === 'radio') return { ...item, checked: element.checked };
    if (element.localName === 'select') return { ...item, value: short(element.selectedOptions[0]?.label, 80), options: [...element.options].slice(0, 30).map((option) => short(option.label, 80)) };
    return type && !/^(button|submit|reset|image)$/.test(type) || element.localName === 'textarea' ? { ...item, value: short(element.value, 200) } : item;
  }) };
})()`;

const find = (state: string, n: number, then: string): string => `(() => {
  const known = globalThis.__branchloomAgentSteps, element = known?.state === ${JSON.stringify(state)} ? known.elements[${n}] : null;
  if (!element?.isConnected) return { problem: 'stale' };
  if (element.localName === 'input' && (element.type === 'password' || element.type === 'file')) return { problem: 'locked' };
  if (element.matches(':disabled')) return { problem: 'stale' };
  element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  ${then}
})()`;
const spot = (state: string, n: number): string => find(state, n, `const box = element.getBoundingClientRect(), x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2), top = document.elementFromPoint(x, y);
  return top && (top === element || element.contains(top)) ? { x, y } : { problem: 'covered' };`);
const fill = (state: string, n: number, text: string): string => find(state, n, `const text = ${JSON.stringify(text)}, tell = (kind) => element.dispatchEvent(new Event(kind, { bubbles: true }));
  if (element.localName === 'select') {
    const option = [...element.options].find((item) => !item.disabled && (item.label.trim() === text || item.value === text));
    if (!option) return { problem: 'value' };
    element.focus(); element.value = option.value; tell('input'); tell('change'); return {};
  }
  if (element.readOnly) return { problem: 'locked' };
  element.focus();
  if (element.isContentEditable) { getSelection().selectAllChildren(element); document.execCommand(text ? 'insertText' : 'delete', false, text); return {}; }
  if (element.localName !== 'textarea' && (element.localName !== 'input' || /^(button|submit|reset|image|checkbox|radio)$/.test(element.type))) return { problem: 'value' };
  element.value = text; if (text && !element.value) return { problem: 'value' };
  tell('input'); tell('change'); return {};`);

const PROBLEMS: Record<string, string> = {
  stale: 'The page has changed since then. Use the newest state and its numbers.',
  locked: 'Password, file and read-only fields stay with the user.',
  covered: 'Something else covers this element. Read the page again.',
  value: 'This element does not take that value.',
};
/** A page takes no clicks before it has drawn its first picture, and a hidden window can finish loading earlier. */
const DRAWN = '(() => new Promise((done) => { setTimeout(done, 1000); requestAnimationFrame(() => requestAnimationFrame(done)); }))()';
const wait = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
async function within<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try { return await Promise.race([work, new Promise<never>((_done, fail) => { timer = setTimeout(() => fail(new Error(message)), ms); })]); }
  finally { clearTimeout(timer); }
}

/** The one page a run works on. Its session is new, stays in memory and has none of the person's logins. */
class LivePage {
  private readonly window: BrowserWindow;
  private readonly own = session.fromPartition(`branchloom-agent-steps-${randomUUID()}`);
  private blocked = new Set<string>();
  constructor(private scope: LiveRun) {
    this.own.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
    this.own.setPermissionCheckHandler(() => false);
    this.own.on('will-download', event => { event.preventDefault(); this.note('download'); });
    this.own.webRequest.onBeforeRequest((details, answer) => {
      const cancel = !pageMayAsk(this.scope, details.url, details.method);
      if (cancel) this.note(`${details.method} ${diagnosticSource(details.url) ?? 'unknown address'}`);
      answer({ cancel });
    });
    this.window = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { session: this.own, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false, disableDialogs: true } });
    const { webContents: page } = this.window;
    page.setAudioMuted(true);
    page.setWindowOpenHandler(({ url }) => { this.note(`new window ${diagnosticSource(url) ?? ''}`.trim()); return { action: 'deny' }; });
    const guard = (event: Electron.Event, url: string) => { if (!pageMayGo(this.scope, page.getURL(), url)) { event.preventDefault(); this.note(`page ${diagnosticSource(url) ?? 'unknown address'}`); } };
    page.on('will-navigate', guard);
    page.on('will-redirect', (event, url) => { if (!pageMayGo({ ...this.scope, rights: { ...this.scope.rights, navigate: true } }, page.getURL(), url)) { event.preventDefault(); this.note(`page ${diagnosticSource(url) ?? 'unknown address'}`); } });
    page.on('will-prevent-unload', event => event.preventDefault());
  }

  get usable(): boolean { return !this.window.isDestroyed() && !this.window.webContents.isCrashed(); }
  matches(run: LiveRun): boolean { return this.usable && this.scope.origin === run.origin; }

  async run(run: LiveRun, step: AgentBrowserStep, allowed: () => boolean): Promise<{ page: AgentBrowserLivePage; name: string }> {
    this.scope = run; this.blocked = new Set();
    const { webContents: page } = this.window;
    let name = '';
    if (step.action === 'open' || step.action === 'navigate') await within(page.loadURL(run.origin + step.path), LOAD_TIMEOUT_MS, 'The page did not load within 15 seconds.');
    else {
      if (step.action === 'reload') page.reload();
      else {
        name = this.names.get(`${step.state}:${step.element}`) ?? '';
        if (step.action === 'click') await this.ask(DRAWN);
        const found = await this.ask<{ problem?: string; x?: number; y?: number }>(step.action === 'click' ? spot(step.state, step.element) : fill(step.state, step.element, step.text));
        if (found.problem) throw new Error(PROBLEMS[found.problem] ?? PROBLEMS.stale);
        if (step.action === 'click') {
          if (!allowed()) throw new Error('Browser permission changed.');
          const at = { x: found.x!, y: found.y!, button: 'left' as const, clickCount: 1 };
          page.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y }); page.sendInputEvent({ type: 'mouseDown', ...at }); page.sendInputEvent({ type: 'mouseUp', ...at });
        }
      }
      await this.settle();
    }
    if (!allowed()) throw new Error('Browser permission changed.');
    return { page: await this.view(), name };
  }

  close(): void {
    if (!this.window.isDestroyed()) this.window.destroy();
    void this.own.clearStorageData().catch(() => undefined);
  }

  private readonly names = new Map<string, string>();
  private note(what: string): void { if (this.blocked.size < 10) this.blocked.add(what.slice(0, 200)); }
  private ask<T>(code: string): Promise<T> { return within(this.window.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]) as Promise<T>, ANSWER_TIMEOUT_MS, 'The page does not answer.'); }

  /** Lets the page react, and waits for a load that the step has started. */
  private async settle(): Promise<void> {
    const end = Date.now() + LOAD_TIMEOUT_MS;
    await wait(250);
    while (this.usable && this.window.webContents.isLoading()) { if (Date.now() > end) throw new Error('The page did not load within 15 seconds.'); await wait(100); }
    await wait(150);
  }

  private async view(): Promise<AgentBrowserLivePage> {
    const state = randomBytes(6).toString('hex'), url = this.window.webContents.getURL();
    const found = await this.ask<{ title: string; text: string; truncated: boolean; elements: AgentBrowserElement[] }>(look(state));
    this.names.clear();
    for (const { n, name } of found.elements) this.names.set(`${state}:${n}`, name);
    return { url, ...found, state, readAt: new Date().toISOString(), blocked: [...this.blocked] };
  }
}

export class AgentBrowserLive implements LiveBrowser {
  private readonly pages = new Map<string, { page: LivePage; idle: NodeJS.Timeout }>();

  async run(run: LiveRun, step: AgentBrowserStep, allowed: () => boolean) {
    if (!allowed()) throw new Error('Browser permission changed.');
    let entry = this.pages.get(run.sessionId);
    if (step.action === 'open' || entry && !entry.page.matches(run)) { this.close(run.sessionId); entry = undefined; }
    if (!entry) {
      if (step.action !== 'open') throw new Error('No page is open. Start with "open".');
      if (this.pages.size >= MAX_PAGES) throw new Error('Too many agent pages are open right now. Try again later.');
      this.pages.set(run.sessionId, entry = { page: new LivePage(run), idle: setTimeout(() => undefined, 0) });
    }
    clearTimeout(entry.idle);
    try { return await entry.page.run(run, step, allowed); }
    finally {
      if (this.pages.get(run.sessionId) === entry) {
        if (entry.page.usable) entry.idle = setTimeout(() => this.close(run.sessionId), IDLE_MS); else this.close(run.sessionId);
      }
    }
  }

  close(sessionId?: string): void {
    for (const [id, { page, idle }] of this.pages) {
      if (sessionId !== undefined && id !== sessionId) continue;
      clearTimeout(idle); this.pages.delete(id); page.close();
    }
  }
}
