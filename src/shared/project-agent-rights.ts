export type CodexWorkflowAccessMode = 'workspace' | 'full';

export interface ProjectCodexWorkflowAccess {
  projectId: string;
  mode: CodexWorkflowAccessMode;
}

export interface SetProjectCodexWorkflowAccessInput extends ProjectCodexWorkflowAccess {
  acknowledgeFullAccess?: boolean;
}

/** Whether Claude Code may run commands in automatic runs of a project on this computer. `shared`: the project belongs to a team. */
export interface ClaudeCommands {
  projectId: string;
  shared: boolean;
  allowed: boolean;
}

export type SetClaudeCommandsInput = ClaudeCommands;
