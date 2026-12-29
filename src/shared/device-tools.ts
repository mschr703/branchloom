/** Local tools are never installed on another device by sharing a pack. */
export type OptionalTool = 'rojo' | 'rojo-plugin' | 'blender';
export interface RojoSession { target: string; port: number; count: number }
export type ToolAction = { action: 'copyStudio'; projectId: string; shared?: boolean } | { action: 'startRojo' } | { action: 'stopRojo' } | { action: 'inspect' } | { action: 'setup'; tools: OptionalTool[] } | { action: 'install' | 'reveal' | 'cancel'; tool: OptionalTool };
export interface ToolStatus {
  id: OptionalTool;
  name: string;
  source: string;
  version: string;
  bytes: number;
  space: number;
  state: 'available' | 'unsupported' | 'managed' | 'detected' | 'space' | 'busy' | 'conflict';
}
export interface ToolStatusReport {
  tools: ToolStatus[];
  studio: boolean;
  studioCopy?: string;
  rojo?: RojoSession;
  failure?: 'failed' | 'changed' | 'cancelled' | 'blender';
}
