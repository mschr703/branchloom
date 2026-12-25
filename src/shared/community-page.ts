const pages = {
  repository: 'https://github.com/mschr703/branchloom',
  issues: 'https://github.com/mschr703/branchloom/issues',
  discord: 'https://discord.gg/cFXXkQjUV6',
  guide: 'https://gitbranchloom.com/docs/',
  license: 'https://github.com/mschr703/branchloom/blob/main/LICENSE',
  software: 'https://github.com/mschr703/branchloom/blob/main/THIRD_PARTY_NOTICES.md',
} as const;

export type CommunityPage = keyof typeof pages;

// Renderer requests are untrusted. Only exact page names may reach the system browser.
export function communityPageUrl(page: unknown): string {
  if (typeof page !== 'string' || !Object.hasOwn(pages, page)) throw new Error('Unknown community page');
  return pages[page as CommunityPage];
}
