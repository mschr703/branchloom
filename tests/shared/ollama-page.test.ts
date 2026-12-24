import { expect, it } from 'vitest';
import { ollamaPageUrl } from '../../src/shared/ollama-page';

it('opens only the pages it knows by name', () => {
  expect(ollamaPageUrl('download')).toBe('https://ollama.com/download');
  expect(ollamaPageUrl('searchModels')).toBe('https://ollama.com/search?c=embedding');
  for (const page of ['https://example.invalid', 'toString', '', null, { page: 'download' }]) expect(() => ollamaPageUrl(page)).toThrow('Unknown Ollama page');
});
