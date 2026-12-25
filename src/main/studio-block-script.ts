import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';

/**
 * What Branchloom asks Roblox Studio for a building block, and how it puts one back.
 * Only generated numbers and base64 ever stand inside of the programs. Names, scripts and other words of the game are data on both ways.
 */
export interface StudioScript { path: string; className: string; source: string }
export interface StudioWord { path: string; field: string; text: string }
export interface StudioSelection { roots: { path: string; className: string }[]; objects: number; outline: string; scripts: StudioScript[]; words: StudioWord[] }
export type RunLuau = (code: string) => Promise<string>;
/** Why there is nothing to read. The person can do something about each of them. */
export type SelectionProblem = 'empty' | 'many' | 'service';
export class StudioSelectionError extends Error { constructor(readonly problem: SelectionProblem | 'changed' | 'unreadable') { super(problem); } }

const PIECE = 80_000, MOST_PIECES = 60, UNPACKED = 32 * 1024 * 1024;

/** The same objects in the same order for both programs. Whatever the person has selected inside of something selected counts once. */
const SELECTED = String.raw`
local http, codec = game:GetService("HttpService"), game:GetService("EncodingService")
local picked, roots = game:GetService("Selection"):Get(), {}
for _, item in ipairs(picked) do
    local inside = false
    for _, other in ipairs(picked) do
        if other ~= item and item:IsDescendantOf(other) then inside = true break end
    end
    if not inside then table.insert(roots, item) end
end
if #roots == 0 then return "empty" end
local total = 0
for _, root in ipairs(roots) do
    if root == game or root.Parent == game then return "service" end
    total += 1 + #root:GetDescendants()
end
if #roots > 40 or total > 8000 then return "many" end
local function plain(name) return (string.gsub(name, "[/%c]", "_")) end
local function place(item)
    local names = {}
    while item and item ~= game do
        table.insert(names, 1, plain(item.Name))
        item = item.Parent
    end
    return table.concat(names, "/")
end
local scripts, words, outline, copies = 0, 0, {}, {}
-- "seen" gets every object of the copy together with the one it was made from. The game itself is never changed.
local function walk(item, copy, path, depth, seen)
    seen(item, copy, path, depth)
    local kept, made = {}, copy:GetChildren()
    for _, child in ipairs(item:GetChildren()) do
        if child.Archivable then table.insert(kept, child) end
    end
    for index, child in ipairs(made) do
        local from = kept[index]
        if #kept ~= #made or from.Name ~= child.Name or from.ClassName ~= child.ClassName then from = child end
        walk(from, child, path .. "/" .. plain(child.Name), depth + 1, seen)
    end
end
local function said(copy, tell)
    if copy:IsA("StringValue") then tell("Value", copy.Value, function() copy.Value = "" end) end
    if copy:IsA("TextLabel") or copy:IsA("TextButton") or copy:IsA("TextBox") then tell("Text", copy.Text, function() copy.Text = "" end) end
    local names, values = {}, copy:GetAttributes()
    for name in pairs(values) do table.insert(names, name) end
    table.sort(names)
    for _, name in ipairs(names) do
        if type(values[name]) == "string" then tell("Attribut " .. name, values[name], function() copy:SetAttribute(name, "") end) end
    end
end
local function each(seen)
    for _, root in ipairs(roots) do
        local done, copy = pcall(function() return root:Clone() end)
        if not done or not copy then return false end
        table.insert(copies, copy)
        walk(root, copy, place(root), 0, seen)
    end
    return true
end
local function finish(answer)
    for _, copy in ipairs(copies) do pcall(function() copy:Destroy() end) end
    return answer
end
-- An answer of Studio ends after about 100,000 characters, so a long one is asked for piece by piece.
local function piece(text)
    local sum = 0
    for at = 1, #text, 61 do sum = (sum * 31 + string.byte(text, at)) % 1000000007 end
    return string.format("%d:%d:", #text, sum) .. string.sub(text, offset + 1, offset + size)
end
`;

const LOOK = String.raw`
local result = {roots = {}, scripts = {}, words = {}}
local editor = game:GetService("ScriptEditorService")
local objects = 0
local whole = each(function(item, copy, path, depth)
    objects += 1
    if depth == 0 then table.insert(result.roots, {path = path, className = copy.ClassName}) end
    if objects <= 3000 then table.insert(outline, string.rep("  ", depth) .. (depth == 0 and path or plain(copy.Name)) .. " (" .. copy.ClassName .. ")") end
    if copy:IsA("LuaSourceContainer") then
        local done, text = pcall(function() return editor:GetEditorSource(item) end)
        if not done or type(text) ~= "string" then text = copy.Source end
        table.insert(result.scripts, {path = path, className = copy.ClassName, source = text})
    end
    said(copy, function(field, text)
        words += 1
        table.insert(result.words, {path = path, field = field, text = utf8.len(text) and text or ""})
    end)
end)
if not whole then return finish("service") end
result.objects, result.outline = objects, table.concat(outline, "\n")
local packed = codec:CompressBuffer(buffer.fromstring(http:JSONEncode(result)), Enum.CompressionAlgorithm.Zstd, 3)
return finish(piece(buffer.tostring(codec:Base64Encode(packed))))
`;

/** The scripts leave their text behind, because that travels as files the person has seen. A number says which one belongs where. */
const TAKE = String.raw`
local whole = each(function(item, copy)
    if copy:IsA("LuaSourceContainer") then
        scripts += 1
        copy.Source = "--branchloom:" .. scripts
    end
    said(copy, function(_, _, clear)
        words += 1
        if hidden[words] then clear() end
    end)
end)
if not whole then return finish("service") end
if scripts ~= wantedScripts or words ~= wantedWords then return finish("changed") end
local done, data = pcall(function() return game:GetService("SerializationService"):SerializeInstancesAsync(copies) end)
if not done then return finish("closed") end
return finish(piece(buffer.tostring(codec:Base64Encode(data))))
`;

const head = (offset: number) => `local offset, size = ${offset}, ${PIECE}\n`;
export const lookScript = (offset: number): string => head(offset) + SELECTED + LOOK;
export const takeScript = (offset: number, scripts: number, words: number, hidden: readonly number[]): string =>
  `${head(offset)}local wantedScripts, wantedWords, hidden = ${scripts}, ${words}, {${hidden.map(index => `[${index + 1}]=true`).join(',')}}\n${SELECTED}${TAKE}`;

function sumOf(text: string): number {
  let sum = 0;
  for (let at = 0; at < text.length; at += 61) sum = (sum * 31 + text.charCodeAt(at)) % 1_000_000_007;
  return sum;
}
/** All pieces of one answer. They have to be of the same thing, or somebody changed the game or the selection in between. */
async function whole(run: RunLuau, script: (offset: number) => string): Promise<string> {
  let text = '', known = '';
  for (let count = 0; count < MOST_PIECES; count++) {
    const answer = (await run(script(text.length))).trim();
    if (['empty', 'many', 'service', 'changed'].includes(answer)) throw new StudioSelectionError(answer as SelectionProblem);
    const [, length, sum, piece] = /^(\d+):(\d+):([A-Za-z0-9+/=]*)$/.exec(answer) ?? [];
    if (!piece) throw new StudioSelectionError(answer === 'closed' ? 'unreadable' : count ? 'changed' : 'unreadable');
    if (known && known !== `${length}:${sum}`) throw new StudioSelectionError('changed');
    known = `${length}:${sum}`; text += piece;
    if (text.length >= Number(length)) {
      if (text.length !== Number(length) || sumOf(text) !== Number(sum)) throw new StudioSelectionError('changed');
      return text;
    }
  }
  throw new StudioSelectionError('many');
}

const isText = (value: unknown, most: number): value is string => typeof value === 'string' && value.length <= most;
const isRows = <T>(value: unknown, most: number, fields: readonly (keyof T & string)[]): value is T[] => Array.isArray(value) && value.length <= most
  && value.every(item => item && typeof item === 'object' && fields.every(field => isText((item as Record<string, unknown>)[field], 1_000_000)));

/** Reads what is selected in Studio. Nothing in the game changes by it. */
export async function readSelection(run: RunLuau): Promise<StudioSelection> {
  const text = await whole(run, lookScript);
  try {
    const found = JSON.parse(zstdDecompressSync(Buffer.from(text, 'base64'), { maxOutputLength: UNPACKED }).toString('utf8')) as StudioSelection;
    // Studio writes an empty list as an empty object.
    for (const key of ['scripts', 'words'] as const) if (!Array.isArray(found[key]) && !Object.keys(found[key] ?? {}).length) found[key] = [];
    if (isRows<StudioSelection['roots'][number]>(found.roots, 40, ['path', 'className']) && found.roots.length && isRows<StudioScript>(found.scripts, 8_000, ['path', 'className', 'source'])
      && isRows<StudioWord>(found.words, 100_000, ['path', 'field', 'text']) && isText(found.outline, 2_000_000) && Number.isSafeInteger(found.objects)) return found;
  } catch { /* Said below. */ }
  throw new StudioSelectionError('unreadable');
}

/** The same objects as Studio saves them, without the text of the scripts and without the values at `hidden`. Null when this Studio does not hand them out. */
export async function takeObjects(run: RunLuau, { scripts, words }: Pick<StudioSelection, 'scripts' | 'words'>, hidden: readonly number[]): Promise<Buffer | null> {
  try { return Buffer.from(await whole(run, offset => takeScript(offset, scripts.length, words.length, hidden)), 'base64'); }
  catch (error) { if (error instanceof StudioSelectionError && error.problem === 'unreadable') return null; throw error; }
}

const PART = 60_000;
/** A folder in ServerStorage, where no script runs. Its attribute tells it from a folder of the person with the same name. */
const FOLDER = String.raw`
local storage, codec = game:GetService("ServerStorage"), game:GetService("EncodingService")
local function decoded(text) return buffer.tostring(codec:Base64Decode(buffer.fromstring(text))) end
local name = decoded(encodedName)
local folder
for _, child in ipairs(storage:GetChildren()) do
    if child:GetAttribute("BranchloomBlock") == token then folder = child end
end
`;
const BEGIN = String.raw`
if not folder then
    folder = Instance.new("Folder")
    folder.Name = name
    folder:SetAttribute("BranchloomBlock", token)
    folder.Parent = storage
end
local part = Instance.new("StringValue")
part.Name = "BranchloomPart" .. number
part.Value = data
part.Parent = folder
return "ok"
`;
const FINISH = String.raw`
if not folder then return "gone" end
local texts = {}
for number = 1, parts do
    local part = folder:FindFirstChild("BranchloomPart" .. number)
    if not part then folder:Destroy() return "gone" end
    table.insert(texts, part.Value)
    part:Destroy()
end
local done, problem = pcall(function()
    local packed = codec:Base64Decode(buffer.fromstring(table.concat(texts)))
    local content = game:GetService("HttpService"):JSONDecode(buffer.tostring(codec:DecompressBuffer(packed, Enum.CompressionAlgorithm.Zstd)))
    local objects = game:GetService("SerializationService"):DeserializeInstancesAsync(codec:Base64Decode(buffer.fromstring(content.model)))
    for _, object in ipairs(objects) do object.Parent = folder end
    for _, object in ipairs(folder:GetDescendants()) do
        if object:IsA("LuaSourceContainer") then
            local number = tonumber(string.match(object.Source, "^%-%-branchloom:(%d+)$"))
            if number then object.Source = content.scripts[number] or "" end
        end
    end
end)
if not done then folder:Destroy() return "failed: " .. string.sub(tostring(problem), 1, 300) end
folder:SetAttribute("BranchloomBlock", nil)
return folder:GetFullName()
`;

export interface InsertedObjects { name: string; model: Buffer; /** In the order in which `takeObjects` counted them. */ scripts: readonly string[] }
/** Puts the objects into the game and returns where they lie. `token` keeps two insertions of the same block apart. */
export async function insertObjects(run: RunLuau, token: string, { name, model, scripts }: InsertedObjects): Promise<string> {
  if (!/^[a-z0-9-]{8,64}$/i.test(token)) throw new Error('Invalid token.');
  const data = zstdCompressSync(Buffer.from(JSON.stringify({ model: model.toString('base64'), scripts }))).toString('base64');
  const before = `local token, encodedName = "${token}", "${Buffer.from(name).toString('base64')}"\n`, parts = Math.ceil(data.length / PART);
  for (let number = 1; number <= parts; number++) {
    const answer = await run(`${before}local number, data = ${number}, "${data.slice((number - 1) * PART, number * PART)}"\n${FOLDER}${BEGIN}`);
    if (answer.trim() !== 'ok') throw new Error(answer.slice(0, 300) || 'Roblox Studio did not take the objects.');
  }
  const answer = (await run(`${before}local parts = ${parts}\n${FOLDER}${FINISH}`)).trim();
  if (!answer || answer === 'gone' || answer.startsWith('failed')) throw new Error(answer.replace(/^failed: /, '').slice(0, 300) || 'Roblox Studio did not take the objects.');
  return answer;
}
