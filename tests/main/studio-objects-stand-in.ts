import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';

/** An object of the synthetic game. `source` makes it a script. */
export interface StandInObject { name: string; className: string; source?: string; value?: string; attributes?: Record<string, string>; children?: StandInObject[] }
interface Game { /** What is selected, with the way to it. */ selected: { parent: string; object: StandInObject }[]; storage: StandInObject[]; /** This Studio does not hand out objects. */ closed?: boolean; /** What it answers instead. */ answer?: string }

/** Real ones are no text either. */
const HEAD = Buffer.from('<roblox!\x89\xff\r\n', 'latin1');
const plain = (name: string) => name.replace(/[/\x00-\x1f]/g, '_');
/** Answers the programs for building blocks in the way Roblox Studio would. It only knows these programs and never runs Luau. */
export function studioObjects(game: Game) {
  const codes: string[] = [];
  let parts: string[] = [];
  const piece = (text: string, code: string) => {
    const [, offset, size] = /^local offset, size = (\d+), (\d+)/.exec(code)!;
    let sum = 0;
    for (let at = 0; at < text.length; at += 61) sum = (sum * 31 + text.charCodeAt(at)) % 1_000_000_007;
    return `${text.length}:${sum}:${text.slice(Number(offset), Number(offset) + Number(size))}`;
  };
  const walk = (seen: (object: StandInObject, path: string, depth: number) => void) => {
    const down = (object: StandInObject, path: string, depth: number) => { seen(object, path, depth); for (const child of object.children ?? []) down(child, `${path}/${plain(child.name)}`, depth + 1); };
    for (const { parent, object } of game.selected) down(object, `${parent}/${plain(object.name)}`, 0);
  };
  /** Every text of an object in the order in which both programs count them. */
  const words = (object: StandInObject): { field: string; text: string; clear: () => void }[] => [
    ...object.value === undefined ? [] : [{ field: object.className === 'StringValue' ? 'Value' : 'Text', text: object.value, clear: () => { object.value = ''; } }],
    ...Object.keys(object.attributes ?? {}).sort().map(name => ({ field: `Attribut ${name}`, text: object.attributes![name]!, clear: () => { object.attributes![name] = ''; } }))];
  const look = () => {
    const result = { roots: [] as object[], scripts: [] as object[], words: [] as object[], objects: 0, outline: '' }, outline: string[] = [];
    walk((object, path, depth) => {
      result.objects++;
      if (!depth) result.roots.push({ path, className: object.className });
      outline.push(`${'  '.repeat(depth)}${depth ? plain(object.name) : path} (${object.className})`);
      if (object.source !== undefined) result.scripts.push({ path, className: object.className, source: object.source });
      result.words.push(...words(object).map(({ field, text }) => ({ path, field, text })));
    });
    // Its JSON writes an empty list as an empty object.
    return JSON.stringify({ ...result, outline: outline.join('\n'), ...(!result.scripts.length && { scripts: {} }), ...(!result.words.length && { words: {} }) });
  };
  const run = async (code: string): Promise<string> => {
    codes.push(code);
    if (game.answer !== undefined) return game.answer;
    const token = /^local token, encodedName = "([^"]+)", "([^"]*)"/.exec(code);
    if (token) {
      const part = /local number, data = (\d+), "([^"]*)"/.exec(code);
      if (part) { parts[Number(part[1]) - 1] = part[2]!; return 'ok'; }
      const content = JSON.parse(zstdDecompressSync(Buffer.from(parts.join(''), 'base64')).toString('utf8')) as { model: string; scripts: string[] }, name = Buffer.from(token[2]!, 'base64').toString('utf8');
      parts = [];
      if (game.closed) return 'failed: The current thread cannot call DeserializeInstancesAsync';
      const objects = JSON.parse(Buffer.from(content.model, 'base64').subarray(HEAD.length).toString('utf8')) as StandInObject[];
      const fill = (object: StandInObject) => { const number = /^--branchloom:(\d+)$/.exec(object.source ?? '')?.[1]; if (number) object.source = content.scripts[Number(number) - 1] ?? ''; object.children?.forEach(fill); };
      objects.forEach(fill);
      game.storage.push({ name, className: 'Folder', children: objects });
      return `ServerStorage.${name}`;
    }
    if (!game.selected.length) return 'empty';
    const wanted = /^local wantedScripts, wantedWords, hidden = (\d+), (\d+), \{([^}]*)\}/m.exec(code);
    if (!wanted) return piece(zstdCompressSync(Buffer.from(look())).toString('base64'), code);
    if (game.closed) return 'closed';
    const hidden = new Set([...wanted[3]!.matchAll(/\[(\d+)\]=true/g)].map(match => Number(match[1]))), copies = structuredClone(game.selected.map(({ object }) => object));
    let scripts = 0, count = 0;
    const strip = (object: StandInObject) => {
      if (object.source !== undefined) object.source = `--branchloom:${++scripts}`;
      for (const { clear } of words(object)) if (hidden.has(++count)) clear();
      object.children?.forEach(strip);
    };
    copies.forEach(strip);
    if (scripts !== Number(wanted[1]) || count !== Number(wanted[2])) return 'changed';
    return piece(Buffer.concat([HEAD, Buffer.from(JSON.stringify(copies))]).toString('base64'), code);
  };
  return { run, game, codes };
}
