import { expect, it } from 'vitest';
import { resultModelHint } from '../../src/main/result-model-hint';

it('keeps ordinary tasks and already specified preview locations free of extra tokens', () => {
  for (const task of ['Fix the checkout button', 'Roblox server inventory', 'Write a .glb to BranchloomPreview/']) {
    expect(resultModelHint(task)).toBe('');
  }
  for (const task of ['A new MeshPart', '3D-Modell erstellen', 'Roblox Studio', 'A .glTF file']) {
    const hint = resultModelHint(task);
    expect(hint).not.toContain('Workspace.BranchloomPreview');
    expect(hint).toContain('intended Workspace paths');
    expect(hint).toContain('already authorized');
    expect(hint).toContain('no specified destination');
  }
});
