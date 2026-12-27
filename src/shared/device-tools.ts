/** Local tools are never installed on another device by sharing a pack. */
export type OptionalTool = 'rojo' | 'rojo-plugin' | 'blender';
export type ToolAction = { action: 'inspect' } | { action: 'setup'; tools: OptionalTool[] } | { action: 'install' | 'reveal' | 'cancel'; tool: OptionalTool };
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
  failure?: 'failed' | 'changed' | 'cancelled';
}
