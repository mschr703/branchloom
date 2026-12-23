// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { messageOf } from '../../src/renderer/App';

it('shows only the reason of a refused action, not the technical wrapper around it', () => {
  expect(messageOf(new Error("Error invoking remote method 'studio:moveCard': Error: Nur mit deiner Freigabe."))).toBe('Nur mit deiner Freigabe.');
  expect(messageOf(new Error('Nicht verbunden.'))).toBe('Nicht verbunden.');
  expect(messageOf('offline')).toBe('offline');
});
