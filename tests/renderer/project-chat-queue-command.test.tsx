// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { sendButton } from '../../src/renderer/dictation-chat';
import type { ProjectSnapshot } from '../../src/shared/types';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each(['hey arbeite bis 20 Uhr', 'Arbeite vier Stunden lang weiter', 'Work for 8 hours'])(
  'routes “%s” to the reviewed queue and keeps the unsent request when navigation fails', async command => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 10, 26, 15));
  const discussProject = vi.fn();
  vi.stubGlobal('studio', { discussProject });
  const snapshot = { project: { id: 'project', name: 'Synthetic', path: '/synthetic', createdAt: '' },
    columns: [], cards: [], agents: [], sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as ProjectSnapshot;
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  const onQueueCommand = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  try {
    await act(async () => root.render(<ProjectChat snapshot={snapshot} onQueueCommand={onQueueCommand} />));
    const field = mount.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
    expect(sendButton(field)?.chat).toBe('private');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, command);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // A dictated command never starts by itself, whatever the person chose for this chat.
    expect(sendButton(field)).toBeNull();
    await act(async () => mount.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(onQueueCommand).toHaveBeenCalledWith(command);
    expect(field.value).toBe(command);
    await act(async () => mount.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(onQueueCommand).toHaveBeenCalledTimes(2);
    expect(field.value).toBe('');
    expect(discussProject).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); mount.remove(); }
});
