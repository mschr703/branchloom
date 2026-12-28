// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ChatStamp, ChatTime, useOwnChatPortrait } from '../../src/renderer/components/ChatStamp';
import { IdeaTurns } from '../../src/renderer/components/IdeaComposer';

const noon = new Date(2026, 9, 8, 12, 4, 17).toISOString();
const tomorrow = new Date(2026, 9, 9, 12, 4, 32).toISOString();

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('shows exact local time for every message and a date only when the day changes in %s', language => {
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(<>
    <ChatStamp language={language} role="user" name="Alex Vega" at={noon} />
    <ChatStamp language={language} role="manager" name="Branchloom" at={noon} before={noon} />
    <ChatStamp language={language} role="agent" name={'Long'.repeat(90)} at={tomorrow} before={noon} />
    <ChatStamp language={language} role="design" name="Design" at="not a date" />
    <ChatStamp language={language} role="user" pending />
  </>);
  expect(box.querySelectorAll('.chat-new-day')).toHaveLength(2);
  expect(box.querySelector('.chat-face')?.textContent).toBe('AV');
  expect(box.querySelectorAll('.brand-symbol')).toHaveLength(1);
  expect(box.querySelectorAll('.chat-unknown')).toHaveLength(1);
  const times = [...box.querySelectorAll('time')];
  expect(times.map(time => time.dateTime)).toEqual([noon, noon, tomorrow]);
  expect(times[0]?.title).toContain('17');
  for (const time of times) {
    expect(time.tabIndex).toBe(0);
    expect(time.getAttribute('aria-label')).toBe(time.title);
    expect(time.title.length).toBeGreaterThan(time.textContent!.length);
  }
  expect(box.textContent).not.toContain('Invalid Date');
});

it('distinguishes a completed run from a message with an actual send time', () => {
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(<ChatStamp language="en" role="agent" name="Alex" at={noon} runEnd />);
  expect(box.querySelector('time')?.title).toMatch(/^Run ended · /);
  expect(box.querySelector('time')?.getAttribute('aria-label')).toBe(box.querySelector('time')?.title);
});

it('keeps afternoon and morning distinct in grouped messages, without assigning a time to an old turn', () => {
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(<>
    <ChatTime narrow language="en" at={new Date(2026, 9, 8, 17, 15).toISOString()} />
    <IdeaTurns turns={[{ role: 'user', text: 'Older' }, { role: 'assistant', text: 'New', sentAt: noon }]} label="Notes" />
  </>);
  expect(box.querySelector('time')?.textContent).toBe('17:15');
  expect(box.querySelector('.idea-turns .chat-unknown')).toBeTruthy();
  expect(box.querySelectorAll('.idea-turns time')).toHaveLength(1);
});

it('never lends an old private portrait to a different project, a new member or a disconnected view', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let deliver!: (profile: unknown) => void;
  const teamMemberProfile = vi.fn().mockImplementationOnce(() => new Promise(resolve => { deliver = resolve; }))
    .mockResolvedValue({ memberId: 'b', revision: 1, picture: 'A'.repeat(36_864) });
  vi.stubGlobal('studio', {
    teamProjectMembers: vi.fn().mockResolvedValue(['a', 'b'].map(id => ({ id, hasProfilePicture: true, profileRevision: 1 }))),
    teamMemberProfile,
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  onTestFinished(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  function View({ id, active }: { id: string; active: boolean }) {
    const picture = useOwnChatPortrait(active, 'scope', 'project-' + id, id);
    return <ChatStamp role="user" name={id} picture={picture} at={noon} />;
  }
  await act(async () => root.render(<View id="a" active />));
  await act(async () => root.render(<View id="b" active />));
  expect(teamMemberProfile).toHaveBeenLastCalledWith({ memberId: 'b', expectedMemberId: 'b', workspaceId: 'scope', projectId: 'project-b' });
  expect(host.querySelectorAll('canvas')).toHaveLength(1);
  await act(async () => root.render(<View id="b" active={false} />));
  await act(async () => deliver({ memberId: 'a', revision: 1, picture: 'A'.repeat(36_864) }));
  expect(host.querySelector('canvas')).toBeNull();
  expect(host.querySelector('.chat-face')?.textContent).toBe('B');
});
