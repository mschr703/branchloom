import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { previewListenerOwnershipAsync, windowsLoopbackListenerPid, windowsProcessDescendsFrom } from '../../src/main/preview-listener';

describe('Windows preview listener ownership', () => {
  it('accepts only a unique loopback listening socket for the requested port', () => {
    const output = `TCP 127.0.0.1:43123 0.0.0.0:0 LISTENING 123\nTCP 127.0.0.1:43124 0.0.0.0:0 LISTENING 456\nTCP 127.0.0.1:43123 127.0.0.1:50123 ESTABLISHED 789`;
    expect(windowsLoopbackListenerPid(output, 43123)).toBe(123);
    expect(windowsLoopbackListenerPid(output, 43124)).toBe(456);
    expect(windowsLoopbackListenerPid(output, 43125)).toBeNull();
    expect(windowsLoopbackListenerPid(`${output}\nTCP 127.0.0.1:43123 0.0.0.0:0 LISTENING 999`, 43123)).toBeNull();
  });

  it('accepts a child or grandchild but not unrelated or cyclic process records', () => {
    const processes = '10,1,100\n20,10,200\n30,20,300\n40,1,400\n50,60,500\n60,50,500';
    expect(windowsProcessDescendsFrom(processes, 30, 10)).toBe(true);
    expect(windowsProcessDescendsFrom(processes, 40, 10)).toBe(false);
    expect(windowsProcessDescendsFrom(processes, 50, 10)).toBe(false);
  });

  it('does not take a later process for the parent whose number it got', () => {
    // 2752 started the shell and ended. The server of a card then got its number, although it runs below that shell itself.
    const processes = '500,2752,639000000000000100\n1884,500,639000000000000200\n2752,1884,639000000000000300\n2800,2752,639000000000000400';
    expect(windowsProcessDescendsFrom(processes, 1884, 2752)).toBe(false);
    expect(windowsProcessDescendsFrom(processes, 2800, 2752)).toBe(true);
    // Without a start time nothing proves who came first.
    expect(windowsProcessDescendsFrom('10,1,0\n20,10,200', 20, 10)).toBe(false);
    expect(windowsProcessDescendsFrom('10,1,100\n20,10,0', 20, 10)).toBe(false);
  });

  if (process.platform === 'win32') it('reads the owner of a real local listener', async () => {
    const server = createServer();
    try {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing local port');
      expect(await previewListenerOwnershipAsync(address.port, process.pid)).toBe('owned');
      expect(await previewListenerOwnershipAsync(address.port, Number.MAX_SAFE_INTEGER)).toBe('foreign');
    } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
  });

  it.runIf(process.platform === 'win32')('looks through all processes only until a server is known, and again once another program answered', async () => {
    const other = createServer();
    const server = spawn(process.execPath, ['-e', "require('node:net').createServer().listen(0, '127.0.0.1', function () { process.send(this.address().port); })"],
      { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
    try {
      const [[port]] = await Promise.all([once(server, 'message') as Promise<[number]>, new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve))]);
      // No process descends from nobody, so nobody gets a yes only for a server that is already known.
      const known = {}, nobody = Number.MAX_SAFE_INTEGER;
      expect(await previewListenerOwnershipAsync(port, nobody, known)).toBe('foreign');
      expect(await previewListenerOwnershipAsync(port, process.pid, known)).toBe('owned');
      expect(await previewListenerOwnershipAsync(port, nobody, known)).toBe('owned');
      expect(await previewListenerOwnershipAsync((other.address() as AddressInfo).port, nobody, known)).toBe('foreign');
      expect(await previewListenerOwnershipAsync(port, nobody, known)).toBe('foreign');
    } finally { server.kill(); await new Promise<void>((resolve) => other.close(() => resolve())); }
  });
});
