import type { CodexTokenUsage } from './usage';

/** US dollars for one million tokens at the standard rate of the API. */
interface ModelPrice { input: number; cached: number; written: number; output: number }

/** The day on which every price below was compared with the pages in `MODEL_PRICE_SOURCES`. */
export const MODEL_PRICES_AS_OF = '2026-12-24';
export const MODEL_PRICE_SOURCES = ['https://platform.claude.com/docs/en/about-claude/pricing',
  'https://developers.openai.com/api/docs/pricing', 'https://learn.chatgpt.com/docs/pricing'] as const;

const price = (input: number, cached: number, written: number, output: number): ModelPrice => ({ input, cached, written, output });
const prices = new Map<string, ModelPrice>([
  ['claude-fable-5-2', price(8, .2, 10, 40)], ['claude-mythos-5-2', price(8, .2, 10, 40)],
  ['claude-fable-5-1', price(10, .25, 12.5, 50)], ['claude-mythos-5-1', price(10, .25, 12.5, 50)],
  ['claude-fable-5', price(10, 1, 12.5, 50)], ['claude-mythos-5', price(10, 1, 12.5, 50)],
  ['claude-opus-5-6', price(4, .2, 5, 20)], ['claude-opus-5-5', price(4, .2, 5, 20)],
  ...['claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-opus-4-5']
    .map(id => [id, price(5, .5, 6.25, 25)] as const),
  ['claude-sonnet-5-6', price(2, .1, 2.5, 10)], ['claude-sonnet-5-5', price(2, .1, 2.5, 10)], ['claude-sonnet-5', price(2, .2, 2.5, 10)],
  ['claude-sonnet-4-6', price(3, .3, 3.75, 15)], ['claude-sonnet-4-5', price(3, .3, 3.75, 15)],
  ['claude-haiku-5-5', price(.1, .01, .125, .5)], ['claude-haiku-4-5', price(1, .1, 1.25, 5)],
  ['gpt-6.3-astra', price(8, .4, 10, 40)], ['gpt-6.2-astra', price(8, .4, 10, 40)],
  ['gpt-6.2-sol', price(2, .1, 2.5, 10)], ['gpt-6.1-sol', price(2, .1, 2.5, 10)],
  ['gpt-6.1-terra', price(1, .05, 1.25, 5)], ['gpt-6-luna', price(.1, .01, .125, .5)],
]);

/** Only a full model name has a price. An alias such as "opus" can mean another model tomorrow. */
export function modelPrice(model: string | null | undefined): ModelPrice | null {
  return prices.get((model ?? '').trim().toLowerCase().replace(/\[1m\]$/, '').replace(/-20\d{6}$/, '')) ?? null;
}

/**
 * What these tokens cost at the list price of the API. This is never a bill: a subscription charges nothing per run,
 * and surcharges for very long requests are not part of it. Null when a figure or the price is missing.
 */
export function listPriceCost(model: string | null | undefined, tokens: CodexTokenUsage | undefined, cacheWriteTokens: number | null = null): number | null {
  const rate = modelPrice(model);
  if (!rate || !tokens || tokens.cachedInputTokens === null) return null;
  const written = Math.min(cacheWriteTokens ?? 0, tokens.inputTokens - tokens.cachedInputTokens);
  const fresh = tokens.inputTokens - tokens.cachedInputTokens - written;
  return (fresh * rate.input + tokens.cachedInputTokens * rate.cached + written * rate.written + tokens.outputTokens * rate.output) / 1_000_000;
}
