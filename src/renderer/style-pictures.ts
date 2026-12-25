import { STYLE_PICTURE_BYTES, STYLE_PICTURE_SIDE } from '../shared/project-style';

export const NO_PICTURE = 'Das ist keine Bilddatei. Kopiere das Bild und füge es hier mit Strg+V ein.';

/** The colours that fill a picture, the strongest first. Shades close to one that is already named do not count again. */
export function mainColours(pixels: Uint8ClampedArray, most: number): string[] {
  const groups = new Map<number, [red: number, green: number, blue: number, count: number]>();
  for (let at = 0; at + 3 < pixels.length; at += 4) {
    const [red, green, blue, solid] = [pixels[at]!, pixels[at + 1]!, pixels[at + 2]!, pixels[at + 3]!];
    if (solid < 128) continue;
    const key = (red >> 4) << 8 | (green >> 4) << 4 | blue >> 4, group = groups.get(key);
    if (group) { group[0] += red; group[1] += green; group[2] += blue; group[3] += 1; } else groups.set(key, [red, green, blue, 1]);
  }
  // A small but strong colour says more about a look than one more grey.
  const weight = ([red, green, blue, count]: number[]) => count! * (1 + 2 * (Math.max(red!, green!, blue!) - Math.min(red!, green!, blue!)) / count! / 255);
  const found: number[][] = [];
  for (const [red, green, blue, count] of [...groups.values()].sort((one, other) => weight(other) - weight(one))) {
    const colour = [red, green, blue].map(sum => Math.round(sum / count));
    if (found.every(other => Math.hypot(...colour.map((value, index) => value - other[index]!)) > 56)) found.push(colour);
    if (found.length === most) break;
  }
  return found.map(colour => '#' + colour.map(value => value.toString(16).padStart(2, '0')).join(''));
}

/** Makes a picture small enough on this device and measures its colours. The file itself stays where it is. */
export async function readStylePicture(file: Blob): Promise<{ bytes: Uint8Array; colours: string[] }> {
  if (!file.type.startsWith('image/')) throw new Error(NO_PICTURE);
  const picture = await createImageBitmap(file).catch(() => { throw new Error('Dieses Bild lässt sich nicht verwenden.'); });
  try {
    const draw = (side: number) => {
      const scale = Math.min(1, side / Math.max(picture.width, picture.height)), sheet = document.createElement('canvas');
      sheet.width = Math.max(1, Math.round(picture.width * scale)); sheet.height = Math.max(1, Math.round(picture.height * scale));
      const context = sheet.getContext('2d', { willReadFrequently: side < STYLE_PICTURE_SIDE })!;
      context.drawImage(picture, 0, 0, sheet.width, sheet.height);
      return { sheet, context };
    };
    const { sheet: small, context } = draw(96), colours = mainColours(context.getImageData(0, 0, small.width, small.height).data, 5);
    const { sheet, context: large } = draw(STYLE_PICTURE_SIDE);
    // Without a ground, see-through parts would turn black.
    large.globalCompositeOperation = 'destination-over'; large.fillStyle = '#ffffff'; large.fillRect(0, 0, sheet.width, sheet.height);
    for (const quality of [.86, .7, .5]) {
      const smaller = await new Promise<Blob | null>(resolve => sheet.toBlob(resolve, 'image/jpeg', quality));
      if (smaller && smaller.size <= STYLE_PICTURE_BYTES) return { bytes: new Uint8Array(await smaller.arrayBuffer()), colours };
    }
    throw new Error('Dieses Bild lässt sich nicht verwenden.');
  } finally { picture.close(); }
}
