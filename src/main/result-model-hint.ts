/** A convention for new assets only. It never grants Studio access or requests an extra export. */
export function resultModelHint(task: string) {
  if (!/(?:\b(?:gltf|glb|meshpart|editablemesh|roblox studio|3d[\s-]*(?:model|asset|mesh))|3D模型|3D-модел)/i.test(task)
    || /BranchloomPreview/i.test(task)) return '';
  return '\nFor new GLB/glTF files with no specified destination, Branchloom can preview BranchloomPreview/. Keep Studio objects at their intended Workspace paths. The optional viewer only reads an already authorized selection. No extra access, uploads or duplicate exports.';
}
