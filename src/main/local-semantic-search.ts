import { MAX_KNOWLEDGE_SOURCES, type SemanticSearchRequest, type SemanticSearchResult } from '../shared/local-knowledge';
import { scanModelContext } from './sensitive-content';
import { containsKnownCredential } from './team-member-content-scan';

/** Never surface arbitrary text, paths or instructions from the model's license field. */
export function searchLicense(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const label = value.trim().replace(/^SPDX-License-Identifier:\s*/i, '');
  if (/^MIT(?: License)?$/i.test(label)) return 'MIT';
  if (/^(?:Apache-2\.0|Apache License,? Version 2\.0)$/i.test(label)) return 'Apache-2.0';
  return ['BSD-2-Clause', 'BSD-3-Clause', 'CC0-1.0', 'CC-BY-4.0', 'MPL-2.0'].find(id => id === label);
}

export function semanticTextBlocked(text: string): boolean {
  // An excerpt can itself contain a filesystem path even when the hit has no path metadata.
  const absolute = /[a-z]:[\\/]|\\|\bfile:|(?:^|[^\p{L}\p{N}_])(?:~|\.{1,2})?\/\S/iu;
  const relative = /[\p{L}\p{N}_.-]\/[^\s/]+(?:\/|\.[\p{L}\p{N}]+)|\/\.[\p{L}\p{N}]/u;
  return absolute.test(text) || relative.test(text) || containsKnownCredential(text) ||
    scanModelContext([{ field: 'Search', text }]).length > 0;
}

export function checkSemanticText(text: string) {
  if (semanticTextBlocked(text)) throw Error('KNOWLEDGE_BLOCKED');
}

export function embeddingRequest({ model, device, query, sources }: SemanticSearchRequest) {
  const e5 = /(?:^|[.:_/-])e5(?:$|[.:_/-])/i.test(model.name);
  return {
    model: model.name, truncate: false,
    input: [(e5 ? 'query: ' : '') + query, ...sources.map(source =>
      (e5 ? 'passage: ' : '') + source.title + '\n' + source.snippet)],
    ...(device === 'cpu' ? { options: { num_gpu: 0 } } : {}),
  };
}

function unitVector(vector: unknown, dimensions?: number): number[] {
  if (!Array.isArray(vector) || !vector.length || vector.length > 8192 ||
    (dimensions !== undefined && vector.length !== dimensions) || !vector.every(Number.isFinite))
    throw Error('KNOWLEDGE_ANSWER');
  const length = Math.hypot(...vector);
  if (!Number.isFinite(length) || !length) throw Error('KNOWLEDGE_ANSWER');
  return vector.map(value => value / length);
}

/** Vectors belong only to this batch. Array.sort is stable for equal cosine scores. */
export function rankTasks(data: Record<string, unknown>, input: SemanticSearchRequest): SemanticSearchResult {
  const { embeddings } = data;
  if (!Array.isArray(embeddings) || embeddings.length !== input.sources.length + 1 ||
    (data.model !== undefined && data.model !== input.model.name) || data.done === false)
    throw Error('KNOWLEDGE_ANSWER');
  const query = unitVector(embeddings[0]);
  const ranked = input.sources.map(({ sourceId }, index) => {
    const vector = unitVector(embeddings[index + 1], query.length);
    const score = vector.reduce((sum, value, i) => sum + value * query[i]!, 0);
    return { sourceId, score };
  });
  ranked.sort((a, b) => b.score - a.score);
  return { ids: ranked.slice(0, MAX_KNOWLEDGE_SOURCES).map(item => item.sourceId) };
}
