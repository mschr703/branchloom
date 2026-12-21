/** A convention for new assets only. It never grants Studio access or requests an extra export. */
export function resultModelHint(task: string) {
  if (!/(?:\b(?:gltf|glb|meshpart|editablemesh|roblox studio|3d[\s-]*(?:model|asset|mesh))|3D模型|3D-модел)/i.test(task)
    || /BranchloomPreview/i.test(task)) return '';
  return '\nFor requested new 3D assets with no specified destination, Branchloom previews static GLB/glTF in BranchloomPreview/ or models in Workspace.BranchloomPreview in an already authorized Studio session. No extra access, uploads or duplicate exports.';
}
