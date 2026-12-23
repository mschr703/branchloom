import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentBrowserPolicy, checkedAgentBrowserTarget, setAgentBrowserPolicy } from '../../src/main/agent-browser-policy';
import { StudioStore } from '../../src/main/store';
import { NO_BROWSER_RIGHTS, type AgentBrowserRights } from '../../src/shared/agent-browser';

const HERE = 'http://127.0.0.1:41001', THERE = 'http://127.0.0.1:41002';
const all: AgentBrowserRights = { navigate: true, reload: true, click: true, type: true, targets: ['https://fonts.example'] };
let root: string, store: StudioStore, shop: string, club: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'browser-rights-')); store = new StudioStore(join(root, 'studio.sqlite'));
  [shop, club] = ['Shop', 'Club'].map(name => { mkdirSync(join(root, name)); return store.createProject({ name, path: join(root, name) }).id; }) as [string, string]; });
afterEach(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
const save = (rights?: AgentBrowserRights, origin = HERE, enabled = true, projectId = shop) => setAgentBrowserPolicy(store, { projectId, enabled, origin, rights });
const rights = (projectId = shop) => agentBrowserPolicy(store, projectId).rights;

describe('rights of the agent browser', () => {
  it('are all off, also when reading is allowed', () => {
    expect(rights()).toEqual(NO_BROWSER_RIGHTS);
    expect(save().rights).toEqual(NO_BROWSER_RIGHTS);
    expect(rights()).toEqual(NO_BROWSER_RIGHTS);
  });

  it('are kept one by one for this project only, also after a restart', () => {
    const one = { ...NO_BROWSER_RIGHTS, click: true, targets: [] };
    expect(save(one).rights).toEqual(one);
    store.close(); store = new StudioStore(join(root, 'studio.sqlite'));
    expect(rights()).toEqual(one);
    expect(rights(club)).toEqual(NO_BROWSER_RIGHTS);
    expect(save(all).rights).toEqual(all);
  });

  it('end with the address they were given for and do not come back with it', () => {
    save(all); save(undefined, THERE);
    expect(rights()).toEqual(NO_BROWSER_RIGHTS);
    save(undefined, HERE);
    expect(rights()).toEqual(NO_BROWSER_RIGHTS);
  });

  it('do not survive an address that was changed without them', () => {
    save(all);
    // A version of Branchloom that does not know the rights yet writes only this table.
    store.db.prepare('UPDATE agent_browser_policy SET origin = ? WHERE project_id = ?').run(THERE, shop);
    expect(rights()).toEqual(NO_BROWSER_RIGHTS);
  });

  it('end when reading is taken back, and stay off when it is allowed again', () => {
    save(all); save(all, HERE, false);
    expect(rights()).toEqual(NO_BROWSER_RIGHTS);
    save();
    expect(rights()).toEqual(NO_BROWSER_RIGHTS);
    save(all);
    store.db.prepare('UPDATE agent_browser_policy SET enabled = 0 WHERE project_id = ?').run(shop);
    expect(rights()).toEqual(NO_BROWSER_RIGHTS);
  });

  it('refuse anything that is not a plain yes or no', () => {
    for (const wrong of [{ ...all, click: 1 }, { ...all, targets: 'https://a.example' }, { ...all, script: true }, 'all', []])
      expect(() => save(wrong as unknown as AgentBrowserRights)).toThrow();
    expect(rights()).toEqual(NO_BROWSER_RIGHTS);
  });

  it('name other addresses exactly, never by pattern', () => {
    expect(checkedAgentBrowserTarget('https://fonts.example/')).toBe('https://fonts.example');
    expect(checkedAgentBrowserTarget('http://127.0.0.1:8000')).toBe('http://127.0.0.1:8000');
    for (const wrong of ['http://fonts.example', 'https://*.example', 'https://fonts.example/css', 'https://fonts.example?x=1', 'https://a:b@fonts.example', 'file:///etc', 'javascript:alert(1)', 'http://127.0.0.1', '*', ''])
      expect(() => checkedAgentBrowserTarget(wrong), wrong).toThrow();
    expect(save({ ...all, targets: ['https://b.example/', 'https://b.example', HERE] }).rights!.targets).toEqual(['https://b.example']);
    expect(() => save({ ...all, targets: Array.from({ length: 9 }, (_, i) => `https://a${i}.example`) })).toThrow();
  });
});
