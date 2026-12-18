import { isIP } from 'node:net';

const FORBIDDEN_EXACT_OR_SUFFIX_HOSTS = [
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'example.com',
  'example.org',
  'example.net',
  'home.arpa',
];

const FORBIDDEN_TLDS = new Set([
  'local',
  'localhost',
  'test',
  'invalid',
  'example',
  'internal',
  'lan',
  'home',
  'corp',
  'localdomain',
]);

const FORBIDDEN_SUBSTRINGS = [
  'placeholder',
  'your-domain',
  'your-confirmed-domain',
  'example-domain',
  'changeme',
];

/**
 * Validates that a canonical production SITE_URL is a clean, root-level public HTTPS origin.
 * Rejects missing values, non-HTTPS protocols, credentials, explicit non-default ports,
 * subpaths, queries, fragments, IPv4/IPv6/loopback literals, single-label hosts,
 * reserved TLDs, and placeholder domains.
 */
export function validateCanonicalSiteUrl(raw, contextLabel = 'Production build') {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error(
      `${contextLabel} blocked: SITE_URL environment variable is required (e.g. SITE_URL=https://your-confirmed-domain). Use "npm run build:preview" for local noindex builds.`,
    );
  }

  const trimmed = raw.trim();
  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new Error(`${contextLabel} blocked: SITE_URL must not contain whitespace or control characters.`);
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${contextLabel} blocked: invalid SITE_URL "${trimmed}". Expected a full https:// origin.`);
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(`${contextLabel} blocked: SITE_URL must use https:// (got "${parsed.protocol}").`);
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error(`${contextLabel} blocked: SITE_URL must not include embedded credentials.`);
  }

  if (parsed.port !== '') {
    throw new Error(
      `${contextLabel} blocked: SITE_URL must not use a non-standard port (":${parsed.port}"). Use standard HTTPS (port 443).`,
    );
  }

  if (parsed.search !== '' || parsed.hash !== '') {
    throw new Error(`${contextLabel} blocked: SITE_URL must not contain query parameters or URL fragments.`);
  }

  if (parsed.pathname !== '/' && parsed.pathname !== '') {
    throw new Error(
      `${contextLabel} blocked: SITE_URL must be an origin root without a subpath (got pathname "${parsed.pathname}").`,
    );
  }

  const rawHost = parsed.hostname.toLowerCase();
  if (!rawHost) {
    throw new Error(`${contextLabel} blocked: SITE_URL is missing a hostname.`);
  }

  const hostUnbracketed =
    rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
  if (isIP(hostUnbracketed) !== 0) {
    throw new Error(
      `${contextLabel} blocked: SITE_URL host "${rawHost}" is an IP literal. Use a real public domain name.`,
    );
  }

  if (rawHost.endsWith('.') || rawHost.startsWith('.') || rawHost.includes('..')) {
    throw new Error(`${contextLabel} blocked: SITE_URL host "${rawHost}" has invalid dot syntax.`);
  }

  const labels = rawHost.split('.');
  if (labels.length < 2) {
    throw new Error(
      `${contextLabel} blocked: SITE_URL host "${rawHost}" must be a fully qualified domain name.`,
    );
  }

  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) {
      throw new Error(`${contextLabel} blocked: invalid DNS label "${label}" in SITE_URL host "${rawHost}".`);
    }
  }

  const tld = labels[labels.length - 1];
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(tld)) {
    throw new Error(`${contextLabel} blocked: invalid TLD ".${tld}" in SITE_URL host "${rawHost}".`);
  }

  if (
    FORBIDDEN_TLDS.has(tld) ||
    FORBIDDEN_EXACT_OR_SUFFIX_HOSTS.some((h) => rawHost === h || rawHost.endsWith(`.${h}`)) ||
    FORBIDDEN_SUBSTRINGS.some((s) => rawHost.includes(s))
  ) {
    throw new Error(
      `${contextLabel} blocked: SITE_URL host "${rawHost}" is a local, reserved, or placeholder domain. Confirm the real canonical domain before publishing.`,
    );
  }

  return parsed.origin;
}
