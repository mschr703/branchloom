import { describe, expect, it } from 'vitest';
import { listPriceCost, modelPrice, MODEL_PRICE_SOURCES, MODEL_PRICES_AS_OF } from '../../src/shared/model-prices';

const tokens = { inputTokens: 1_000_000, cachedInputTokens: 600_000, outputTokens: 100_000 };

describe('list prices of the API', () => {
  it('knows a model only by its full name, also with a date or the long context', () => {
    expect(modelPrice('claude-opus-5-6')).toMatchObject({ input: 4, output: 20 });
    for (const name of ['claude-opus-5-6[1m]', 'Claude-Opus-5-6', 'claude-opus-5-6-20260901']) expect(modelPrice(name)).toBe(modelPrice('claude-opus-5-6'));
    for (const name of ['opus', 'sonnet', 'claude-opus', 'claude-opus-9', 'gpt-6', '', null, undefined]) expect(modelPrice(name)).toBeNull();
  });

  it('counts fresh, cached, written and answered tokens at their own price', () => {
    // 0.4 Mio. × 4 + 0.6 Mio. × 0.20 + 0.1 Mio. × 20
    expect(listPriceCost('claude-opus-5-6', tokens)).toBeCloseTo(1.6 + .12 + 2, 10);
    // 0.1 of the 0.4 Mio. was written to the cache, at 5 instead of 4
    expect(listPriceCost('claude-opus-5-6', tokens, 100_000)).toBeCloseTo(1.2 + .5 + .12 + 2, 10);
    expect(listPriceCost('gpt-6.2-sol', { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 })).toBe(0);
  });

  it('says nothing where a figure or the price is missing', () => {
    expect(listPriceCost('opus', tokens)).toBeNull();
    expect(listPriceCost('claude-opus-5-6', undefined)).toBeNull();
    expect(listPriceCost('claude-opus-5-6', { ...tokens, cachedInputTokens: null })).toBeNull();
  });

  it('names the day and the pages of the prices', () => {
    expect(MODEL_PRICES_AS_OF).toMatch(/^\d{4}-\d\d-\d\d$/);
    for (const source of MODEL_PRICE_SOURCES) expect(new URL(source).protocol).toBe('https:');
  });
});
