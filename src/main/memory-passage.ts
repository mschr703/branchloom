import { scanModelContext } from './sensitive-content';

export function unsafe(fields: string[]): boolean {
  return fields.some((text) => /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(text)
    || /(?:passw(?:ord|ort|d)|kennwort|\bpwd|api[_-]?key|token|secret)["']?\s*(?:[:=]|ist\b|is\b)\s*\S|\bbearer\s+\S/i.test(text))
    || scanModelContext(fields.map((text) => ({ field: 'Memory', text }))).length > 0;
}

export const compact = (value: string) => value.replace(/\s+/gu, ' ').trim();

export function clip(text: string, limit: number, focus = 0): string {
  if (text.length <= limit) return text;
  const start = Math.max(0, Math.min(focus - 120, text.length - limit + 1));
  const end = start + limit - (start ? 1 : 0);
  const cut = end < text.length;
  const part = text.slice(start, cut ? end - 1 : end).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, '').trim();
  return (start ? '…' : '') + part + (cut ? '…' : '');
}
