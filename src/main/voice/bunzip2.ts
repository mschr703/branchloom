const BLOCK = 0x314159265359, END = 0x177245385090;
const FAST = 10, OUT = 1 << 20;
const damaged = () => new Error('Die gepackte Datei ist beschädigt.');

/**
 * Unpacks bzip2, the format the speech models are published in. Node has no reader for it.
 * Block checksums are not compared: the caller checks the SHA-256 of the archive before and of every file after.
 */
export function* bunzip2(read: () => Uint8Array | null): Generator<Uint8Array> {
  let chunk: Uint8Array = new Uint8Array(0), at = 0, held = 0, bits = 0;
  function more(): boolean {
    while (at === chunk.length) { const next = read(); if (!next) return false; chunk = next; at = 0; }
    return true;
  }
  /** Up to 24 bits. */
  function take(count: number): number {
    while (bits < count) { if (!more()) throw damaged(); held = held << 8 | chunk[at++]!; bits += 8; }
    bits -= count;
    return held >>> bits & (1 << count) - 1;
  }
  const magic = () => take(24) * 0x1000000 + take(24);

  const out = new Uint8Array(OUT);
  let files = 0;
  for (;;) {
    bits -= bits % 8;
    if (files && !bits && !more()) return;
    if (take(24) !== 0x425a68) throw damaged();
    const size = (take(8) - 48) * 100_000;
    if (size < 100_000 || size > 900_000) throw damaged();
    files++;
    const block = new Uint32Array(size);
    let used = 0;

    for (let kind = magic(); kind !== END; kind = magic()) {
      if (kind !== BLOCK) throw damaged();
      take(24); take(8);
      if (take(1)) throw damaged();
      const origin = take(24);

      const symbols: number[] = [];
      const groups = take(16);
      for (let group = 0; group < 16; group++) if (groups & 0x8000 >> group) {
        const present = take(16);
        for (let bit = 0; bit < 16; bit++) if (present & 0x8000 >> bit) symbols.push(group * 16 + bit);
      }
      const last = symbols.length + 1, tableCount = take(3), selectorCount = take(15);
      if (!symbols.length || tableCount < 2 || tableCount > 6 || !selectorCount) throw damaged();
      const order = Array.from({ length: tableCount }, (_, index) => index);
      const selectors = new Uint8Array(selectorCount);
      for (let index = 0; index < selectorCount; index++) {
        let rank = 0;
        while (take(1)) if (++rank >= tableCount) throw damaged();
        const [table] = order.splice(rank, 1);
        order.unshift(table!);
        selectors[index] = table!;
      }
      const tables = order.map(() => {
        const lengths = new Uint8Array(last + 1);
        let length = take(5);
        for (let symbol = 0; symbol <= last; symbol++) {
          while (take(1)) length += take(1) ? -1 : 1;
          if (length < 1 || length > 20) throw damaged();
          lengths[symbol] = length;
        }
        return codeTable(lengths);
      });

      // Move-to-front list and run lengths, straight into the block.
      const counts = new Uint32Array(256), front = Uint8Array.from(symbols);
      let length = 0, selected = 0, left = 0, table = tables[0]!, run = 0, step = 1;
      for (;;) {
        if (!left) { if (selected >= selectorCount) throw damaged(); table = tables[selectors[selected++]!]!; left = 50; }
        left--;
        // The code for one symbol. Most fit into the short table.
        while (bits < FAST && more()) { held = held << 8 | chunk[at++]!; bits += 8; }
        const quick = bits >= FAST ? table.quick[held >>> bits - FAST & (1 << FAST) - 1]! : 0;
        let symbol: number;
        if (quick) { bits -= quick & 31; symbol = quick >>> 5; }
        else {
          let size = 1, code = take(1);
          while (code >= table.limit[size]!) { if (++size > 20) throw damaged(); code = code * 2 + take(1); }
          symbol = table.symbols[code - table.offset[size]!]!;
        }
        if (symbol <= 1) { run += step << symbol; step *= 2; if (run > size) throw damaged(); continue; }
        if (run) {
          const byte = front[0]!;
          if (length + run > size) throw damaged();
          counts[byte]! += run;
          block.fill(byte, length, length += run);
          run = 0; step = 1;
        }
        if (symbol === last) break;
        const byte = front[symbol - 1]!;
        front.copyWithin(1, 0, symbol - 1);
        front[0] = byte;
        if (length >= size) throw damaged();
        counts[byte]!++;
        block[length++] = byte;
      }

      // Undo the block sorting: the upper 24 bits link each byte to the next one.
      if (origin >= length) throw damaged();
      for (let byte = 0, sum = 0; byte < 256; byte++) { const count = counts[byte]!; counts[byte] = sum; sum += count; }
      for (let index = 0; index < length; index++) { const byte = block[index]! & 255; const to = counts[byte]!++; block[to] = (block[to]! | index << 8) >>> 0; }

      // Four equal bytes are followed by how many more there are.
      let position = block[origin]! >>> 8, before = -1, same = 0;
      for (let index = 0; index < length; index++) {
        const entry = block[position]!, byte = entry & 255;
        position = entry >>> 8;
        if (same === 4) {
          if (used + byte > OUT) { yield out.slice(0, used); used = 0; }
          out.fill(before, used, used += byte);
          same = 0; before = -1;
          continue;
        }
        same = byte === before ? same + 1 : 1;
        before = byte;
        if (used === OUT) { yield out.slice(0, used); used = 0; }
        out[used++] = byte;
      }
    }
    take(24); take(8);
    if (used) yield out.slice(0, used);
  }
}

/** Codes of one length follow each other. `limit` is the first code that needs another bit. */
function codeTable(lengths: Uint8Array) {
  const symbols: number[] = [], limit = new Int32Array(21), offset = new Int32Array(21), quick = new Uint16Array(1 << FAST);
  for (let length = 1, code = 0; length <= 20; length++, code *= 2) {
    offset[length] = code - symbols.length;
    for (let symbol = 0; symbol < lengths.length; symbol++) if (lengths[symbol] === length) {
      if (length <= FAST) quick.fill(symbol << 5 | length, code << FAST - length, code + 1 << FAST - length);
      symbols.push(symbol);
      code++;
    }
    limit[length] = code;
  }
  return { symbols, limit, offset, quick };
}
