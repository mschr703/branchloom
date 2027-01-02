import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { ResultModel, ResultPart } from '../../shared/result-models';

import { cameraSpan, type ModelView } from './useResultModelCamera';
import { blockCanvas, supportedBlocks } from './result-model-blocks';

function studioGeometry(part: ResultPart) {
  switch (part.shape) {
    case 'Ball': return new T.SphereGeometry(.5, 24, 16);
    // Studio cylinders run along local X. Three's default axis is Y.
    case 'Cylinder': return new T.CylinderGeometry(.5, .5, 1, 32).rotateZ(Math.PI / 2);
    case 'Block': return new T.BoxGeometry();
    case 'Mesh': {
      const mesh = part.mesh;
      if (!mesh?.positions.length || mesh.positions.length % 9) throw Error();
      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position', new T.Float32BufferAttribute(mesh.positions, 3));
      if (mesh.uv) geometry.setAttribute('uv', new T.Float32BufferAttribute(mesh.uv, 2));
      geometry.computeVertexNormals();
      return geometry;
    }
  }
}

function studioModel(parts: ResultPart[]) {
  const group = new T.Group();
  const primitives = new Map<ResultPart['shape'], T.BufferGeometry>();
  for (const part of parts) {
    const { shape, mesh, size, transparency, color, cf: a } = part;
    const geometry = primitives.get(shape) ?? studioGeometry(part);
    if (shape !== 'Mesh') primitives.set(shape, geometry);
    const material = new T.MeshStandardMaterial({
      color: new T.Color().fromArray(color).multiplyScalar(1 / 255).convertSRGBToLinear(),
      roughness: .7, opacity: 1 - transparency, transparent: transparency > 0, depthWrite: transparency === 0,
    });
    if (mesh?.uv && mesh.pixels && mesh.width && mesh.height) {
      const texture = new T.DataTexture(new Uint8Array(mesh.pixels), mesh.width, mesh.height);
      texture.colorSpace = T.SRGBColorSpace;
      texture.magFilter = texture.minFilter = T.LinearFilter;
      texture.wrapS = texture.wrapT = T.RepeatWrapping;
      texture.needsUpdate = true;
      material.map = texture;
    }
    const object = new T.Mesh(geometry, material);
    object.position.fromArray(a);
    object.quaternion.setFromRotationMatrix(new T.Matrix4().set(
      a[3]!, a[4]!, a[5]!, 0, a[6]!, a[7]!, a[8]!, 0, a[9]!, a[10]!, a[11]!, 0, 0, 0, 0, 1,
    )).normalize();
    // Mesh positions already incorporate the size from the source part.
    if (shape !== 'Mesh') object.scale.fromArray(size);
    group.add(object);
  }
  return group;
}

async function embeddedGlb(bytes: Uint8Array) {
  // All reads use the transferred binary. Never let a model initiate a URL request,
  // even a blob:, data: or file: request, in the privileged app renderer.
  const manager = new T.LoadingManager().setURLModifier(() => { throw Error(); });
  const loader = new GLTFLoader(manager);
  const images = new Set<ImageBitmap>();
  let failed = false;
  loader.register(parser => {
    const { buffers, images: sources = [] } = parser.json;
    if (!Array.isArray(buffers) || buffers.length !== 1 || buffers[0].uri !== undefined || !Array.isArray(sources)) throw Error();
    for (const image of sources) {
      if (image.uri !== undefined || !Number.isInteger(image.bufferView) ||
          !['image/png', 'image/jpeg'].includes(image.mimeType)) throw Error();
    }
    // The usual GLTFLoader path creates object URLs. Decode buffer views directly
    // instead, retaining Three's sampler, color space and texture transforms.
    parser.loadImageSource = async index => {
      const source = sources[index];
      const data: ArrayBuffer = await parser.getDependency('bufferView', source.bufferView);
      const bitmap = await createImageBitmap(new Blob([data], { type: source.mimeType }), { colorSpaceConversion: 'none' });
      if (failed) { bitmap.close(); throw Error(); }
      images.add(bitmap);
      const texture = new T.Texture(bitmap);
      texture.needsUpdate = true;
      return texture;
    };
    return { name: 'embeddedImages' };
  });
  const close = () => images.forEach(image => image.close());
  try {
    const gltf = await loader.parseAsync(new Uint8Array(bytes).buffer, '');
    if (!gltf.scene) throw Error();
    return { object: gltf.scene, close };
  } catch (error) {
    failed = true;
    close();
    throw error;
  }
}

function materials(object: T.Mesh) {
  return Array.isArray(object.material) ? object.material : [object.material];
}

function release(root: T.Object3D) {
  const resources = new Set<{ dispose(): void }>();
  root.traverse(object => {
    if (object instanceof T.SkinnedMesh) resources.add(object.skeleton);
    if (!(object instanceof T.Mesh || object instanceof T.Line || object instanceof T.Points)) return;
    resources.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      resources.add(material);
      for (const value of Object.values(material)) if (value instanceof T.Texture) resources.add(value);
    }
  });
  resources.forEach(resource => resource.dispose());
}

export async function loadModel(data: ResultModel['data']) {
  const { object, close } = data.kind === 'parts' ? { object: studioModel(data.parts), close: undefined }
    : await embeddedGlb(data.bytes);
  const dispose = () => { release(object); close?.(); };
  const bounds = new T.Box3().setFromObject(object);
  const size = bounds.getSize(new T.Vector3());
  const extent = Math.max(size.x, size.y, size.z);
  if (!Number.isFinite(extent) || extent <= 0) { dispose(); throw Error(); }
  const root = new T.Group();
  const offset = new T.Group();
  offset.position.copy(bounds.getCenter(new T.Vector3())).negate();
  offset.add(object);
  root.add(offset);
  root.scale.setScalar(4 / extent);
  object.traverse(node => {
    if (node instanceof T.Mesh) {
      node.castShadow = materials(node).every(mat => mat.opacity >= .85);
      node.receiveShadow = true;
    }
  });
  return { root, ground: -2 * size.y / extent, dispose };
}

function drawAxes(canvas: HTMLCanvasElement, camera: T.Camera) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const inverse = camera.quaternion.clone().invert();
  const axes = ['#c94444', '#32825b', '#3467ba'].map((color, i) => ({
    color, label: 'XYZ'.charAt(i), point: new T.Vector3().setComponent(i, 21).applyQuaternion(inverse),
  }));
  ctx.setTransform(2, 0, 0, 2, 62, 62);
  ctx.clearRect(-31, -31, 62, 62);
  ctx.lineWidth = 1.6;
  ctx.font = 'bold 8px Arial';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const { point, color, label } of axes.sort((a, b) => a.point.z - b.point.z)) {
    const x = point.x, y = -point.y;
    ctx.fillStyle = ctx.strokeStyle = color;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(x, y); ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 6.3, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = 'white';
    ctx.fillText(label, x, y + .5);
  }
}

export function createModelScene(canvas: HTMLCanvasElement, axes: HTMLCanvasElement, initial: ModelView, onError: () => void, light = 1, allowBlockDraft = false) {
  const context = canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'low-power' });
  if (!context && !allowBlockDraft) throw Error();
  const renderer = context ? new T.WebGLRenderer({ canvas, context, alpha: true }) : null;
  const fallback = renderer ? null : blockCanvas(canvas);
  if (renderer) {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
  }
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-3, 3, 3, -3, .05, 110);
  const key = new T.DirectionalLight('#fff1da', 2.2 * light);
  key.position.set(4, 8, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -.0002;
  key.shadow.normalBias = .012;
  key.shadow.radius = 4;
  key.shadow.camera.far = 22;
  const rim = new T.DirectionalLight('#cae5ff', 1.6 * light);
  rim.position.set(-5, 5, -4);
  const fill = new T.DirectionalLight('#eff6ff', .6 * light);
  fill.position.set(-4, 1, 6);
  const floor = new T.Mesh(new T.PlaneGeometry(90, 90), new T.ShadowMaterial({ opacity: .16 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const grid = new T.GridHelper(100, 96, '#8f999f', '#8f999f');
  grid.material.transparent = true;
  grid.material.depthWrite = false;
  const sky = new T.HemisphereLight('#fffaff', '#e9edff', 1.8 * light);
  scene.add(key, rim, fill, sky, floor, grid);

  let model: Awaited<ReturnType<typeof loadModel>> | undefined;
  let frame = 0, width = 0, height = 0, generation = 0;
  let view = initial;
  let stopped = false;
  function draw() {
    frame = 0;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!model || stopped || !w || !h) return;
    if (width !== w || height !== h) {
      width = w; height = h;
      renderer?.setSize(w, h, false);
    }
    const { x, y, yaw, pitch, zoom, wire } = view;
    const half = cameraSpan(w) / (2 * zoom), hx = half * Math.max(1, w / h), hy = half * Math.max(1, h / w);
    camera.left = -hx + x; camera.right = hx + x;
    camera.top = hy + y; camera.bottom = -hy + y;
    camera.updateProjectionMatrix();
    camera.position.setFromSphericalCoords(18, Math.PI / 2 - pitch, yaw);
    camera.lookAt(0, 0, 0);
    floor.visible = pitch > .014 && !wire;
    grid.visible = pitch > .014;
    grid.material.opacity = .17 * Math.min(1, Math.max(0, (pitch - .012) / .165), zoom);
    try {
      if (renderer) renderer.render(scene, camera);
      else fallback?.draw(model.root, camera, grid, [key, rim, fill], sky, wire);
      drawAxes(axes, camera);
    } catch { onError(); }
  }
  function invalidate() {
    if (!frame && !stopped) frame = requestAnimationFrame(draw);
  }
  function updateWire() {
    model?.root.traverse(node => {
      if (node instanceof T.Mesh) for (const mat of materials(node)) {
        if ('wireframe' in mat) mat.wireframe = view.wire;
      }
    });
    if (renderer) renderer.shadowMap.needsUpdate = true;
  }
  function clear() {
    if (!model) return;
    scene.remove(model.root);
    model.dispose();
    model = undefined;
  }
  const resize = new ResizeObserver(invalidate);
  resize.observe(canvas);
  canvas.addEventListener('webglcontextlost', onError);
  return {
    async select(data: ResultModel['data']) {
      const request = ++generation;
      clear();
      if (fallback && !supportedBlocks(data)) {
        fallback.clear();
        if (!stopped) onError();
        return;
      }
      const next = await loadModel(data);
      if (stopped || generation !== request) { next.dispose(); return; }
      model = next;
      scene.add(model.root);
      floor.position.y = model.ground - .016;
      grid.position.y = model.ground - .017;
      updateWire();
      invalidate();
    },
    update(next: ModelView) {
      const changed = view.wire !== next.wire;
      view = next;
      if (changed) updateWire();
      invalidate();
    },
    dispose() {
      stopped = true;
      canvas.removeEventListener('webglcontextlost', onError);
      resize.disconnect();
      cancelAnimationFrame(frame);
      clear();
      key.shadow.dispose();
      release(scene);
      fallback?.clear();
      renderer?.dispose();
    },
  };
}
