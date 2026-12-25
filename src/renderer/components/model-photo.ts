import * as T from 'three';
import { loadModel } from './result-model-scene';

const TILT = .36, MARGIN = 1.07;
/** Plain colours look the way they were chosen, also in the sun. */
export const PLAIN_LIGHT = .72;

/** How a model looks from one or more sides, next to each other. Without `ground` everything around it stays clear. */
export async function photographModel(bytes: Uint8Array, side: number, sides: readonly number[], ground?: string): Promise<Blob> {
  const canvas = document.createElement('canvas'), sheet = document.createElement('canvas'), context = canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'low-power' });
  if (!context) throw new Error('No WebGL');
  const model = await loadModel({ kind: 'glb', bytes });
  let renderer: T.WebGLRenderer | undefined;
  try {
    renderer = new T.WebGLRenderer({ canvas, context, alpha: true });
    renderer.setSize(side, side, false);
    renderer.shadowMap.enabled = true;
    sheet.width = side * sides.length; sheet.height = side;
    const paper = sheet.getContext('2d')!, scene = new T.Scene(), camera = new T.OrthographicCamera(-1, 1, 1, -1, .05, 60);
    if (ground) { paper.fillStyle = ground; paper.fillRect(0, 0, sheet.width, side); }
    const key = new T.DirectionalLight('#fff1da', 2.2 * PLAIN_LIGHT), rim = new T.DirectionalLight('#cae5ff', 1.6 * PLAIN_LIGHT), floor = new T.Mesh(new T.PlaneGeometry(30, 30), new T.ShadowMaterial({ opacity: .18 }));
    key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.normalBias = .012; key.shadow.radius = 4;
    floor.rotation.x = -Math.PI / 2; floor.position.y = model.ground - .01; floor.receiveShadow = true;
    scene.add(model.root, key, rim, new T.HemisphereLight('#fffaff', '#e9edff', 2.1 * PLAIN_LIGHT), floor);
    const box = new T.Box3().setFromObject(model.root), corners = [0, 1, 2, 3, 4, 5, 6, 7].map(at => new T.Vector3(at & 1 ? box.max.x : box.min.x, at & 2 ? box.max.y : box.min.y, at & 4 ? box.max.z : box.min.z));
    for (const [at, yaw] of sides.entries()) {
      camera.position.setFromSphericalCoords(18, Math.PI / 2 - TILT, yaw);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      // The light comes with the camera, so that the back is not dark.
      key.position.set(4, 8, 5).applyAxisAngle(T.Object3D.DEFAULT_UP, yaw - sides[0]!); rim.position.set(-5, 5, -4).applyAxisAngle(T.Object3D.DEFAULT_UP, yaw - sides[0]!);
      const seen = new T.Box3().setFromPoints(corners.map(corner => corner.clone().applyMatrix4(camera.matrixWorldInverse))), middle = seen.getCenter(new T.Vector3()), size = seen.getSize(new T.Vector3()), half = Math.max(size.x, size.y) / 2 * MARGIN;
      camera.left = middle.x - half; camera.right = middle.x + half; camera.top = middle.y + half; camera.bottom = middle.y - half;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
      paper.drawImage(canvas, at * side, 0);
    }
    key.shadow.dispose(); floor.geometry.dispose(); floor.material.dispose();
    return await new Promise((resolve, reject) => { sheet.toBlob(made => { if (made) resolve(made); else reject(new Error('No picture')); }, 'image/png'); });
  } finally {
    model.dispose();
    renderer?.dispose();
    // A window may only hold a few of these at the same time.
    renderer?.forceContextLoss();
  }
}
