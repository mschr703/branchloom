import { setTimeout as sleep } from 'node:timers/promises';
import { githubAppTransport, ProjectGitHub } from './project-github';

type DeviceOptions = {
  /** Supply only from trusted desktop configuration, never a project, renderer or team response. */
  clientId?: string;
  showCode: (code: string) => Promise<boolean>;
  openDevice: (url: string) => Promise<void>;
  signal?: AbortSignal;
};
type Credential = { token: string; expiresAt: number };
const verification = 'https://github.com/login/device';
const denied = 'GitHub-Anmeldung abgebrochen oder abgelaufen. Bitte erneut anmelden.';
const failure = 'GitHub konnte die Anmeldung nicht bestätigen.';
const eightHours = 8 * 60 * 60;

function seconds(value: unknown, limit: number) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new Error(failure);
  return Math.min(value, limit);
}

async function post(endpoint: 'device/code' | 'oauth/access_token', data: Record<string, string>, signal?: AbortSignal) {
  try {
    const timeout = AbortSignal.timeout(20_000);
    const response = await fetch('https://github.com/login/' + endpoint, {
      method: 'POST', redirect: 'error', body: new URLSearchParams(data),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { Accept: 'application/json', 'User-Agent': 'Branchloom' },
    });
    if (!response.ok) throw new Error();
    const result: unknown = await response.json();
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
    return result as Record<string, unknown>;
  } catch { throw new Error(failure); }
}

async function authorize(clientId: string, { showCode, openDevice, signal }: DeviceOptions): Promise<Credential> {
  const started = Date.now();
  const data = await post('device/code', { client_id: clientId }, signal);
  const challenge = data.device_code;
  if (data.verification_uri !== verification || typeof challenge !== 'string' || !/^[a-z0-9]{40}$/i.test(challenge) ||
    typeof data.user_code !== 'string' || !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(data.user_code)) throw new Error(failure);
  const end = started + seconds(data.expires_in, 900) * 1000;
  let delay = Math.max(5, seconds(data.interval ?? 5, 900));
  if (signal?.aborted || !await showCode(data.user_code) || Date.now() >= end || signal?.aborted) throw new Error(denied);
  await openDevice(verification);

  while (!signal?.aborted && Date.now() + delay * 1000 < end) {
    try { await sleep(delay * 1000, undefined, { signal }); }
    catch { throw new Error(denied); }
    if (Date.now() >= end || signal?.aborted) break;
    const token = await post('oauth/access_token', { client_id: clientId, device_code: challenge,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }, signal);
    if (token.error === 'authorization_pending') continue;
    if (token.error === 'slow_down') {
      delay = Math.max(delay + 5, seconds(token.interval ?? 5, 900));
      continue;
    }
    if (token.error || signal?.aborted || Date.now() >= end) break;
    if (token.token_type !== 'bearer' || typeof token.access_token !== 'string' ||
      !/^ghu_[a-z0-9_-]{20,512}$/i.test(token.access_token)) throw new Error(failure);
    return { token: token.access_token, expiresAt: Date.now() + seconds(token.expires_in ?? eightHours, eightHours) * 1000 };
  }
  throw new Error(denied);
}

/** One instance per local authenticated project session. Nothing is serialized or sent to the team.
 * Closing the session drops the access token; no refresh token or client secret is needed. */
export function githubFromDevice(options: DeviceOptions): ProjectGitHub {
  const clientId = options.clientId ?? process.env.BRANCHLOOM_GITHUB_APP_CLIENT_ID;
  if (!clientId) return new ProjectGitHub();
  if (!/^(?:Iv1\.|Iv23)[a-zA-Z0-9]{16,60}$/.test(clientId)) throw new Error('Ungültige GitHub App Client-ID.');
  let credential: Credential | undefined;
  let busy = false;
  options.signal?.addEventListener('abort', () => { credential = undefined; }, { once: true });
  const api = new ProjectGitHub(githubAppTransport(async () => {
    if (!credential || credential.expiresAt <= Date.now() || options.signal?.aborted) {
      credential = undefined;
      throw new Error(denied);
    }
    return credential.token;
  }, options.signal));
  api.login = async () => {
    if (busy || options.signal?.aborted) throw new Error(denied);
    busy = true;
    credential = undefined;
    try {
      const session = await authorize(clientId, options);
      if (options.signal?.aborted) throw new Error(denied);
      credential = session;
    } catch { throw new Error(denied); }
    finally { busy = false; }
  };
  return api;
}
