/** A sound of the free collection in the Creator Store stays at Roblox. A game plays it by its number, so there is no file. */
const NUMBER = /^[1-9]\d{4,18}$/;
export const isRobloxSound = (value: unknown): value is string => typeof value === 'string' && NUMBER.test(value);

/** Where people listen to it. */
export const robloxPage = (id: string) => `https://create.roblox.com/store/asset/${id}`;
export const robloxSearch = (words: string) => `https://create.roblox.com/store/audio?keyword=${encodeURIComponent(words)}`;

/** The number in an address from Roblox, and the name when the address has one. Games and people have numbers as well, these are not taken. */
export function soundInLink(link: string): { id: string; name?: string } | undefined {
  const text = link.trim(), plain = text.replace(/^rbxassetid:\/\//i, '');
  if (isRobloxSound(plain)) return { id: plain };
  let url: URL;
  try { url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`); } catch { return undefined; }
  if (!/^https?:$/.test(url.protocol) || url.username || !['create.roblox.com', 'www.roblox.com', 'roblox.com'].includes(url.hostname)) return undefined;
  const [, id, slug] = /^\/(?:store\/asset|marketplace\/asset|dashboard\/creations\/store|library)\/(\d+)(?:\/([^/]*))?/.exec(url.pathname) ?? [undefined, /^\/asset\/?$/.test(url.pathname) ? url.searchParams.get('id') : undefined];
  if (!isRobloxSound(id)) return undefined;
  let name = '';
  try { name = decodeURIComponent(slug ?? '').replace(/[\s_-]+/gu, ' ').trim(); } catch { /* The number is what counts. */ }
  return { id, ...(name && name !== 'configure' && { name }) };
}
