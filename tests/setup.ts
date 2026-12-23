import { vi } from 'vitest';

// Many waits last until Git or PowerShell has answered. On a busy Windows computer
// that takes longer than the one second vi.waitFor allows by itself.
const waitFor = vi.waitFor;
vi.waitFor = (check, options) => waitFor(check, typeof options === 'number' ? options : { timeout: 10_000, ...options });
