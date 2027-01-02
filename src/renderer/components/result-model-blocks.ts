import * as T from 'three';
import type { ResultModel } from '../../shared/result-models';

export function supportedBlocks(data: ResultModel['data']) {
  return data.kind === 'parts' && data.parts.length > 0 && data.parts.length <= 256 &&
    data.parts.every(part => part.shape === 'Block' && part.transparency === 0 && part.mesh === undefined &&
      part.size.length === 3 && part.size.every(value => Number.isFinite(value) && value > 0) &&
      part.cf.length === 12 && part.cf.every(Number.isFinite) &&
      part.color.length === 3 && part.color.every(value => value >= 0 && value <= 255));
}

// Orthographic projection makes depth linear across each triangle. Test at pixel centres so
// crossing blocks hide one another correctly even when neither face is wholly in front.
function triangle(image: ImageData, depth: Float32Array, a: T.Vector3, b: T.Vector3, c: T.Vector3, rgb: number) {
  if (a.y > b.y) [a, b] = [b, a];
  if (b.y > c.y) [b, c] = [c, b];
  if (a.y > b.y) [a, b] = [b, a];
  const span = c.y - a.y;
  const area = (b.x - a.x) * span - (c.x - a.x) * (b.y - a.y);
  if (!area || !span) return;
  const slope = ((b.z - a.z) * span - (c.z - a.z) * (b.y - a.y)) / area;
  const { width, height, data } = image;
  for (let y = Math.max(0, Math.ceil(a.y - .5)); y < Math.min(height, c.y - .5); y++) {
    const t = (y + .5 - a.y) / span;
    const x0 = a.x + t * (c.x - a.x);
    const lo = y + .5 < b.y ? a : b, hi = lo === a ? b : c;
    const x1 = lo.x + (y + .5 - lo.y) * (hi.x - lo.x) / (hi.y - lo.y);
    const left = Math.max(0, Math.ceil(Math.min(x0, x1) - .5));
    const right = Math.min(width, Math.ceil(Math.max(x0, x1) - .5));
    let z = a.z + t * (c.z - a.z) + slope * (left + .5 - x0);
    for (let i = y * width + left, end = y * width + right; i < end; i++, z += slope) {
      if (z >= depth[i]!) continue;
      depth[i] = z;
      const p = i * 4;
      data[p] = rgb >> 16; data[p + 1] = (rgb >> 8) & 255; data[p + 2] = rgb & 255; data[p + 3] = 255;
    }
  }
}

/** Only for an explicitly selected block draft when WebGL2 is absent. Reuse the fitted scene,
 * camera and lights. Limit both the backing store and projected work for overlapping boxes. */
export function blockCanvas(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error();
  let image: ImageData | undefined, depth: Float32Array | undefined;
  return {
    clear() {
      image = undefined;
      depth = undefined;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    },
    draw(root: T.Group, camera: T.OrthographicCamera, grid: T.GridHelper, lights: T.DirectionalLight[], sky: T.HemisphereLight, wire: boolean) {
      camera.updateMatrixWorld();
      root.updateMatrixWorld(true);
      const boxes: T.Mesh<T.BoxGeometry, T.MeshStandardMaterial>[] = [];
      let area = 0;
      root.traverse(node => {
        if (!(node instanceof T.Mesh)) return;
        boxes.push(node);
        const { x, y, z } = node.getWorldScale(new T.Vector3());
        area += x * y + x * z + y * z;
      });
      const w = canvas.clientWidth, h = canvas.clientHeight;
      const coverage = area / ((camera.right - camera.left) * (camera.top - camera.bottom));
      const scale = Math.min(window.devicePixelRatio || 1, 2, 1600 / Math.max(w, h),
        Math.sqrt(1_048_576 / (w * h * Math.max(1, coverage / 16))));
      const width = Math.max(1, Math.floor(w * scale)), height = Math.max(1, Math.floor(h * scale));
      if (canvas.width !== width || canvas.height !== height || !image || !depth) {
        canvas.width = width; canvas.height = height;
        image = ctx.createImageData(width, height);
        depth = new Float32Array(width * height);
      }
      const project = (v: T.Vector3) => {
        v.project(camera);
        return v.set((v.x + 1) * width / 2, (1 - v.y) * height / 2, v.z);
      };
      image.data.fill(0);
      depth.fill(Infinity);
      if (wire) ctx.clearRect(0, 0, width, height);
      const directions = lights.map(light => light.position.clone().normalize());
      const sun = directions[0]!;
      ctx.beginPath();
      for (const box of boxes) {
        const position = box.geometry.getAttribute('position'), normals = box.geometry.getAttribute('normal');
        const index = box.geometry.index!, matrix = new T.Matrix3().getNormalMatrix(box.matrixWorld);
        const points = Array.from({ length: position.count }, (_, i) =>
          new T.Vector3().fromBufferAttribute(position, i).applyMatrix4(box.matrixWorld));
        const screen = points.map(v => project(v.clone()));
        for (let i = 0; i < index.count; i += 3) {
          const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
          const n = new T.Vector3().fromBufferAttribute(normals, a).applyNormalMatrix(matrix);
          // Project all sun-facing triangles as one shadow, without stacking opacity.
          if (!wire && grid.visible && n.dot(sun) > 0) {
            const shadow = (v: T.Vector3) => project(v.clone().addScaledVector(sun, (grid.position.y - v.y) / sun.y));
            const u = shadow(points[a]!), v = shadow(points[b]!), r = shadow(points[c]!);
            ctx.moveTo(u.x, u.y); ctx.lineTo(v.x, v.y); ctx.lineTo(r.x, r.y); ctx.closePath();
          }
          if (!wire && n.dot(camera.position) <= 0) continue;
          const color = sky.groundColor.clone().lerp(sky.color, .5 * (1 + n.y)).multiplyScalar(sky.intensity);
          lights.forEach((light, j) => {
            const amount = light.intensity * Math.max(0, n.dot(directions[j]!));
            color.add(light.color.clone().multiplyScalar(amount));
          });
          color.multiply(box.material.color).multiplyScalar(1 / Math.PI);
          const u = screen[a]!, v = screen[b]!, r = screen[c]!;
          if (wire) {
            ctx.strokeStyle = color.getStyle();
            ctx.beginPath(); ctx.moveTo(u.x, u.y); ctx.lineTo(v.x, v.y); ctx.lineTo(r.x, r.y); ctx.closePath(); ctx.stroke();
          } else triangle(image, depth, u, v, r, color.getHex());
        }
      }
      if (!wire) ctx.putImageData(image, 0, 0);
      if (!grid.visible) return;
      ctx.save();
      ctx.globalCompositeOperation = 'destination-over';
      if (!wire) { ctx.fillStyle = 'rgba(0,0,0,.16)'; ctx.fill(); }
      ctx.strokeStyle = '#8f999f';
      ctx.globalAlpha = grid.material.opacity;
      ctx.beginPath();
      const lines = grid.geometry.getAttribute('position');
      for (let i = 0; i < lines.count; i++) {
        const v = project(new T.Vector3().fromBufferAttribute(lines, i).add(grid.position));
        if (i % 2) ctx.lineTo(v.x, v.y); else ctx.moveTo(v.x, v.y);
      }
      ctx.stroke();
      ctx.restore();
    },
  };
}
