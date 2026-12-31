import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { STUDIO_SERVER } from '../shared/roblox-studio';
import type { AgentPreset } from '../shared/types';
import type { RobloxStudio, StudioRun, StudioSummary } from './roblox-studio';

const route = '/v1/studio', MAX_BODY = 16 * 1024 * 1024;
const versions = ['2025-03-26', '2025-06-18', '2025-11-25'];
export const NO_STUDIO_ACCESS = { BRANCHLOOM_STUDIO_URL: '', BRANCHLOOM_STUDIO_TOKEN: '' };
/** Keep user-configured Studio MCP servers out of this run. */
export function studioCodexProfile(agent: AgentPreset): AgentPreset {
  return agent.kind === 'codex' && !agent.args.includes('--ignore-user-config') ? { ...agent, args: [...agent.args, '--ignore-user-config'] } : agent;
}

/** Ephemeral MCP registration. Never interpolate the bearer token into a command line. */
export function studioCodexArgs(access: typeof NO_STUDIO_ACCESS): string[] {
  const url = access.BRANCHLOOM_STUDIO_URL;
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/v1\/studio$/.test(url) || !access.BRANCHLOOM_STUDIO_TOKEN)
    throw new Error('Invalid local Studio endpoint.');
  return ['--disable', 'apps', '--disable', 'plugins', '-c',
    `mcp_servers.${STUDIO_SERVER}={url='${url}',bearer_token_env_var='BRANCHLOOM_STUDIO_TOKEN',tool_timeout_sec=600,required=true}`];
}
/** Claude Code fills in both values itself, so neither the address nor the token stands in a file or on the command line. */
export const studioServers = JSON.stringify({ mcpServers: { [STUDIO_SERVER]: {
  type: 'http', url: '${BRANCHLOOM_STUDIO_URL}', headers: { Authorization: 'Bearer ${BRANCHLOOM_STUDIO_TOKEN}' }, timeout: 600_000 } } }, null, 2);

function respond(res: ServerResponse, status: number, data?: unknown): void {
  if (res.destroyed) return;
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(data === undefined ? undefined : JSON.stringify(data));
}

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > MAX_BODY) throw new Error('Oversized message.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const fields = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** A run on a team card. It holds Studio from before the team server hears of it until its process has ended. */
export interface MemberStudio {
  place: string;
  environment: typeof NO_STUDIO_ACCESS;
  named: (title: string, runId: string) => void;
  finish: () => Promise<StudioSummary | null>;
}

/** What an agent sees of Roblox Studio: a local address that answers one run, with the tools released for it and only for its game. */
export class RobloxStudioBridge {
  private server: Server | null = null;
  private origin = '';
  private grant: { token: string; runId: string } | null = null;

  constructor(readonly studio: RobloxStudio) {}

  async start(): Promise<void> {
    const server = this.server = createServer((req, res) => { void this.handle(req, res).catch(() => respond(res, 500, {})); });
    server.headersTimeout = 5_000;
    server.maxConnections = 32;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') return reject(new Error('Studio bridge unavailable.'));
        this.origin = `127.0.0.1:${address.port}`;
        server.off('error', reject).on('error', () => this.close()).unref();
        resolve();
      });
    });
  }

  begin(run: StudioRun): typeof NO_STUDIO_ACCESS {
    if (!this.origin) throw new Error('Die Verbindung zu Roblox Studio ist nicht verfügbar. Starte Branchloom neu.');
    this.studio.begin(run);
    this.grant = { token: randomBytes(32).toString('base64url'), runId: run.id };
    return { BRANCHLOOM_STUDIO_URL: `http://${this.origin}${route}`, BRANCHLOOM_STUDIO_TOKEN: this.grant.token };
  }

  member({ projectId, workspaceId, cardId, expectedMemberId: memberId }: { projectId: string; workspaceId: string; cardId: string; expectedMemberId?: string }): MemberStudio {
    // A member's Studio run requests write access. Refuse before claiming the card
    // so even a client that ignores tool errors cannot report a successful edit.
    const place = this.studio.project(projectId).place;
    if (place && !place.key.startsWith('file:'))
      throw new Error('Speichere das Spiel in Studio als lokale Entwicklungskopie und wähle diese Datei für die Teamkarte aus.');
    const id = randomUUID(), environment = this.begin({ id, projectId, title: '', workspaceId, cardId, memberId });
    return { environment, place: this.studio.project(projectId).place!.name, named: (title, runId) => this.studio.named(id, title, runId), finish: () => this.finish(id) };
  }

  /** From here on a process that the run left behind reaches nothing any more. */
  finish(runId: string): Promise<StudioSummary | null> {
    if (this.grant?.runId === runId) this.grant = null;
    return this.studio.finish(runId);
  }

  close(): void {
    this.grant = null;
    this.origin = '';
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = null;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.origin || req.headers.host !== this.origin || req.headers.origin !== undefined || req.url !== route
      || req.headers['sec-fetch-site'] !== undefined && req.headers['sec-fetch-site'] !== 'none') return respond(res, 403, {});
    const { grant } = this;
    if (!grant || req.headers.authorization !== `Bearer ${grant.token}`) return respond(res, 401, {});
    if (req.method !== 'POST') return respond(res, 405, {});
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) return respond(res, 415, {});
    let message: Record<string, unknown>;
    try { message = fields(await body(req)); } catch { return respond(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid message.' } }); }
    const id = typeof message.id === 'string' || typeof message.id === 'number' ? message.id : null;
    // Notifications expect no answer.
    if (id === null) return respond(res, 202);
    const params = fields(message.params);
    // Studio can take minutes, for example to make a model. Without a first byte the agent would give up after one.
    const streams = message.method === 'tools/call' && /\btext\/event-stream\b/.test(req.headers.accept ?? '');
    const alive = streams ? setInterval(() => res.write(': working\n\n'), 15_000) : undefined;
    if (streams) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.write(': working\n\n');
    }
    const answer = (data: object) => {
      clearInterval(alive);
      if (!streams) return respond(res, 200, { jsonrpc: '2.0', id, ...data });
      if (!res.destroyed) res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, ...data })}\n\n`);
    };
    try {
      const result = message.method === 'initialize' ? { protocolVersion: versions.find(version => version === params.protocolVersion) ?? versions.at(-1),
        capabilities: { tools: {} }, serverInfo: { name: 'Branchloom Roblox Studio', version: '1' } }
        : message.method === 'ping' ? {}
          : message.method === 'tools/list' ? { tools: await this.studio.tools(grant.runId) }
            : message.method === 'tools/call' && typeof params.name === 'string' ? await this.studio.call(grant.runId, params.name, fields(params.arguments)) : null;
      answer(result ? { result } : { error: { code: -32601, message: 'Not offered.' } });
    } catch (error) {
      answer({ error: { code: -32000, message: error instanceof Error ? error.message : 'Roblox Studio is not available.' } });
    }
  }
}
