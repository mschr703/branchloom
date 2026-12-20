import type { AgentPreset } from './types';

export type AgentProgram = Exclude<AgentPreset['kind'], 'custom'>;
export interface AgentLookupRequest { profileIds?: string[]; refresh?: boolean }
export type ProgramLanguage = 'de' | 'en' | 'fr' | 'zh-CN' | 'ru';

export const agentPrograms = {
  codex: {
    provider: 'OpenAI', name: 'Codex CLI', command: 'codex', login: 'codex login',
    guide: 'https://developers.openai.com/codex/cli/', winget: 'OpenAI.Codex',
  },
  claude: {
    provider: 'Anthropic', name: 'Claude Code', command: 'claude', login: 'claude auth login',
    guide: 'https://code.claude.com/docs/en/overview', winget: 'Anthropic.ClaudeCode',
  },
  gemini: {
    provider: 'Google', name: 'Gemini CLI', command: 'gemini', login: 'gemini',
    guide: 'https://geminicli.com/docs/get-started/', winget: null,
  },
  antigravity: {
    provider: 'Google', name: 'Antigravity CLI', command: 'agy', login: 'agy',
    guide: 'https://antigravity.google/docs/install/', winget: null,
  },
} as const satisfies Record<AgentProgram, object>;

export type AgentProgramRequest =
  | { action: 'guide'; kind: AgentProgram }
  | { action: 'install'; kind: AgentProgram; language: ProgramLanguage }
  | { action: 'loginStatus'; kind: AgentProgram; profileId?: string };

export type ProgramOutcome = 'cancelled' | 'installed' | 'alreadyInstalled' | 'manual' | 'busy' |
  'installFailed' | 'timeout' | 'guideOpened' | 'signedIn' | 'unconfirmed' | 'notChecked' | 'failed';

export const confirmationLabels = {
  de: ['Installieren', 'Abbrechen', 'WinGet installiert dieses Programm und benötigte Abhängigkeiten für dein Windows-Konto. Die Anmeldung erfolgt danach beim Anbieter.'],
  en: ['Install', 'Cancel', 'WinGet will install this program and its dependencies for your Windows account. Sign in with the provider afterwards.'],
  fr: ['Installer', 'Annuler', 'WinGet installera ce programme et ses dépendances pour votre compte Windows. Connectez-vous ensuite auprès du fournisseur.'],
  'zh-CN': ['安装', '取消', 'WinGet 将为你的 Windows 账户安装此程序及所需的依赖项。安装完成后，请登录服务商账户。'],
  ru: ['Установить', 'Отмена', 'WinGet установит программу и её зависимости для вашей учётной записи Windows. Затем войдите в аккаунт у поставщика.'],
} as const satisfies Record<ProgramLanguage, readonly [string, string, string]>;
