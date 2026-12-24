const pages = {
  download: 'https://ollama.com/download',
  models: 'https://ollama.com/search',
  searchModels: 'https://ollama.com/search?c=embedding',
} as const;

export type OllamaPage = keyof typeof pages;

// The window only names a page. No address from it reaches the system browser.
export function ollamaPageUrl(page: unknown): string {
  if (typeof page !== 'string' || !Object.hasOwn(pages, page)) throw new Error('Unknown Ollama page');
  return pages[page as OllamaPage];
}
