/** Static glTF subset for the local results viewer. Limit work done by the loader
 * as well as file size: buffer views, accessors and mesh instances can alias. */
type JsonObject = Record<string, unknown>;
export type ModelView = { data: Buffer; stride: number };

export function check(value: unknown): asserts value {
  if (!value) throw new Error('Unsupported or invalid preview model');
}

export function object(value: unknown): JsonObject {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value as JsonObject;
}

export function list(value: unknown, limit: number): unknown[] {
  if (value === undefined) return [];
  check(Array.isArray(value) && value.length <= limit);
  return value;
}

export function integer(value: unknown, max: number, min = 0): number {
  check(typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max);
  return value;
}

export function item<T>(values: T[], index: unknown): T {
  return values[integer(index, values.length - 1)]!;
}

function vector(value: unknown, length: number) {
  check(Array.isArray(value) && value.length === length && value.every(Number.isFinite));
}

const extensions = new Set(['KHR_materials_unlit', 'KHR_texture_transform', 'KHR_materials_emissive_strength']);

// Validate the final, self-contained document before giving it to GLTFLoader.
// Extras are application-specific and can be copied into Three.js userData.
function checkDocument(value: unknown, depth = 0) {
  check(depth <= 24);
  if (typeof value === 'number') check(Math.abs(value) <= 1e9);
  if (typeof value === 'string') check(value.length <= 2048);
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    check(value.length <= 8192);
    for (const child of value) checkDocument(child, depth + 1);
    return;
  }
  const record = object(value);
  check(record.uri === undefined);
  delete record.extras;
  if (record.name !== undefined) check(typeof record.name === 'string' && record.name.length <= 256);
  if (record.extensions !== undefined) {
    for (const key of Object.keys(object(record.extensions))) check(extensions.has(key));
  }
  for (const key in record) {
    check(key.length <= 128 && !(key in Object.prototype));
    checkDocument(record[key], depth + 1);
  }
}

function materials(doc: JsonObject, textures: number) {
  function texture(info: unknown) {
    if (info === undefined) return;
    const t = object(info);
    integer(t.index, textures - 1);
    if (t.texCoord !== undefined) integer(t.texCoord, 3);
    const transform = t.extensions && object(t.extensions).KHR_texture_transform;
    if (transform !== undefined) {
      const ext = object(transform);
      if (ext.texCoord !== undefined) integer(ext.texCoord, 3);
      if (ext.offset !== undefined) vector(ext.offset, 2);
      if (ext.scale !== undefined) vector(ext.scale, 2);
      if (ext.rotation !== undefined) check(typeof ext.rotation === 'number');
    }
  }
  const values = list(doc.materials, 256).map(object);
  for (const material of values) {
    if (material.alphaMode !== undefined) check(['OPAQUE', 'MASK', 'BLEND'].some(mode => mode === material.alphaMode));
    if (material.alphaCutoff !== undefined) check(typeof material.alphaCutoff === 'number');
    if (material.doubleSided !== undefined) check(typeof material.doubleSided === 'boolean');
    if (material.pbrMetallicRoughness !== undefined) {
      const pbr = object(material.pbrMetallicRoughness);
      if (pbr.baseColorFactor !== undefined) vector(pbr.baseColorFactor, 4);
      if (pbr.metallicFactor !== undefined) check(typeof pbr.metallicFactor === 'number');
      if (pbr.roughnessFactor !== undefined) check(typeof pbr.roughnessFactor === 'number');
      texture(pbr.baseColorTexture);
      texture(pbr.metallicRoughnessTexture);
    }
    if (material.emissiveFactor !== undefined) vector(material.emissiveFactor, 3);
    texture(material.normalTexture);
    texture(material.emissiveTexture);
    texture(material.occlusionTexture);
  }
  return values;
}

function readAccessors(doc: JsonObject, views: ModelView[]) {
  let total = 0;
  return list(doc.accessors, 4096).map(value => {
    const a = object(value);
    check(a.sparse === undefined);
    const view = item(views, a.bufferView);
    const count = integer(a.count, 1_500_000, 1);
    const component = integer(a.componentType, 5126);
    check([5121, 5123, 5125, 5126].includes(component));
    const size = component === 5121 ? 1 : component === 5123 ? 2 : 4;
    const components = ['SCALAR', 'VEC2', 'VEC3', 'VEC4'].findIndex(type => type === a.type) + 1;
    check(components > 0);
    const offset = a.byteOffset === undefined ? 0 : integer(a.byteOffset, view.data.length);
    const stride = view.stride || components * size;
    check(stride >= components * size && offset % size === 0);
    check(offset + (count - 1) * stride + components * size <= view.data.length);
    if (view.stride) {
      check(offset % stride + components * size <= stride);
      check((Math.floor(offset / stride) + count) * stride <= view.data.length);
    }
    total += count * components * size;
    check(total <= 32 * 1024 * 1024);
    if (a.min !== undefined) vector(a.min, components);
    if (a.max !== undefined) vector(a.max, components);
    check(a.normalized === undefined || typeof a.normalized === 'boolean');
    let maxIndex = -1;
    if (components === 1) {
      check(!view.stride && !a.normalized && component !== 5126);
      for (let i = 0; i < count; i++) {
        maxIndex = Math.max(maxIndex, view.data.readUIntLE(offset + i * stride, size));
      }
    } else if (component === 5126) {
      check(!a.normalized);
      for (let i = 0; i < count; i++) {
        for (let j = 0; j < components; j++) {
          check(Math.abs(view.data.readFloatLE(offset + i * stride + j * size)) <= 1e9);
        }
      }
    } else check(a.normalized && component !== 5125);
    return { count, components, component, maxIndex };
  });
}

function meshes(doc: JsonObject, views: ModelView[], textureCount: number) {
  const accessors = readAccessors(doc, views);
  const surface = materials(doc, textureCount);
  let primitiveCount = 0;
  let triangleCount = 0;
  let vertexCount = 0;
  return list(doc.meshes, 1024).map(value => {
    const mesh = object(value);
    const primitives = list(mesh.primitives, 1024);
    check(mesh.weights === undefined && primitives.length > 0);
    let triangles = 0;
    for (const primitive of primitives.map(object)) {
      check(++primitiveCount <= 1024 && primitive.targets === undefined);
      check(primitive.mode === undefined || primitive.mode === 4);
      if (primitive.material !== undefined) item(surface, primitive.material);
      const attributes = object(primitive.attributes);
      const position = item(accessors, attributes.POSITION);
      // Indexed primitives can reuse huge vertex arrays with only three indices.
      vertexCount += position.count;
      check(vertexCount <= 3_000_000);
      for (const [semantic, index] of Object.entries(attributes)) {
        const a = item(accessors, index);
        check(a.count === position.count);
        if (semantic === 'POSITION' || semantic === 'NORMAL') check(a.components === 3 && a.component === 5126);
        else if (semantic === 'TANGENT') check(a.components === 4 && a.component === 5126);
        else if (semantic === 'COLOR_0') check(a.components === 3 || a.components === 4);
        else check(/^TEXCOORD_[0-3]$/.test(semantic) && a.components === 2);
      }
      let vertices = position.count;
      if (primitive.indices !== undefined) {
        const indices = item(accessors, primitive.indices);
        check(indices.components === 1 && indices.maxIndex < position.count);
        vertices = indices.count;
      }
      check(vertices % 3 === 0);
      triangles += vertices / 3;
    }
    triangleCount += triangles;
    check(triangleCount <= 500_000);
    return { triangles, draws: primitives.length };
  });
}

export function checkScene(doc: JsonObject, views: ModelView[], textureCount: number) {
  checkDocument(doc);
  for (const field of [doc.extensionsUsed, doc.extensionsRequired]) {
    for (const ext of list(field, extensions.size)) check(typeof ext === 'string' && extensions.has(ext));
  }
  check(doc.animations === undefined && doc.skins === undefined && doc.cameras === undefined);
  const geometry = meshes(doc, views, textureCount);
  const nodes = list(doc.nodes, 2048).map(object);
  const scenes = list(doc.scenes, 16).map(object);
  const selected = doc.scene === undefined ? 0 : integer(doc.scene, scenes.length - 1);
  const visited = new Set<JsonObject>();
  let triangles = 0;
  let draws = 0;
  function visit(index: unknown, depth: number) {
    const node = item(nodes, index);
    check(depth <= 64 && !visited.has(node));
    visited.add(node);
    check(node.skin === undefined && node.camera === undefined && node.weights === undefined);
    if (node.matrix !== undefined) {
      check(node.rotation === undefined && node.translation === undefined && node.scale === undefined);
      vector(node.matrix, 16);
    }
    if (node.rotation !== undefined) vector(node.rotation, 4);
    if (node.translation !== undefined) vector(node.translation, 3);
    if (node.scale !== undefined) vector(node.scale, 3);
    if (node.mesh !== undefined) {
      const mesh = item(geometry, node.mesh);
      triangles += mesh.triangles;
      draws += mesh.draws;
      check(triangles <= 500_000 && draws <= 2048);
    }
    for (const child of list(node.children, nodes.length)) visit(child, depth + 1);
  }
  check(scenes.length > 0);
  for (const [i, scene] of scenes.entries()) {
    const before = draws;
    for (const root of list(scene.nodes, nodes.length)) visit(root, 1);
    if (i === selected) check(draws > before);
  }
  check(visited.size === nodes.length);
}
