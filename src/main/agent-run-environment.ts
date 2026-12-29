import { delimiter, isAbsolute } from 'node:path';
import { gitPathEnvironment } from './git-long-paths';
import type { AgentPreset } from '../shared/types';

type Kind = AgentPreset['kind'];

// Card tools start with a small OS environment. Never inherit arbitrary project
// secrets, Git overrides, runtime injection flags or another session's bridges.
const system = [
  'SystemRoot', 'WINDIR', 'SystemDrive', 'COMSPEC', 'PATHEXT', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432',
  'ProgramData', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME',
  'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR',
];
const configuration: Record<Kind, string[]> = {
  codex: ['CODEX_HOME'],
  claude: ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_GIT_BASH_PATH'],
  gemini: ['GEMINI_CLI_HOME', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION'],
  antigravity: [],
  custom: [],
};
const login: Record<Kind, string[]> = {
  codex: ['CODEX_API_KEY', 'OPENAI_API_KEY'],
  claude: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN'],
  gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS'],
  antigravity: [],
  custom: [],
};

/** Version and configuration queries need no API credentials. */
export function agentProbeEnvironment(kind: Kind, source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of [...system, ...configuration[kind]]) {
    const value = source[key];
    if (value) env[key] = value;
  }
  // Normalize Windows Path/PATH and exclude implicit cwd lookup and npm's local shims.
  env.PATH = (source.PATH ?? source.Path ?? '').split(delimiter)
    .filter(entry => isAbsolute(entry) && !/[\\/]node_modules[\\/]\.bin[\\/]?$/i.test(entry)).join(delimiter);
  return env;
}

/** Add only the selected provider's login. Session-specific permissions are added by the caller. */
export function cardAgentEnvironment(kind: Kind, source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env = { ...agentProbeEnvironment(kind, source), ...gitPathEnvironment };
  for (const key of login[kind]) {
    const value = source[key];
    if (value) env[key] = value;
  }
  return env;
}
