export async function cloudJson(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('CLOUD_UNAVAILABLE');
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 16_384) { await reader.cancel(); throw new Error('Too large'); }
      chunks.push(Buffer.from(part.value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { throw new Error('CLOUD_UNAVAILABLE'); }
}
