import { checkedParts, MODEL_LENGTH, PARTS_MOST, writeModel, type ModelLook, type ModelShape, type Vec } from '../shared/block-model';
import { fromStudio } from '../shared/block-model-roblox';
import { CREATION_NAME, creationLine } from '../shared/creations';
import { studioPathNames } from '../shared/result-models';
import type { RunLuau } from './roblox-studio';

/** Where a model stands in a game, also one that others are copied from. */
const PLACES = ['Workspace', 'ReplicatedStorage', 'ServerStorage'];
const WHERE = 'Give the path of the model with slashes, for example Workspace/Market/Fountain.', AS_IT_IS = 'Leave the model as it is.';
/** Thinner parts exist in a game, and nobody would see them. */
const THIN = 0.05, CLEAR = 0.3;
const metals = new Set(['Metal', 'DiamondPlate', 'CorrodedMetal', 'Foil']), glasses = new Set(['Glass', 'Ice', 'ForceField']);
const shapes: Record<string, ModelShape> = { Block: 'block', Ball: 'ball', Cylinder: 'cylinder', Wedge: 'wedge' };
const lookOf = (material: string, clear: number): ModelLook => material === 'Neon' ? 'glow' : metals.has(material) ? 'metal' : glasses.has(material) || clear >= CLEAR ? 'glass' : 'plain';

/** Only reads. The names of the way there are bytes in it, so none of them can become part of the program. */
function program(place: string, names: readonly string[]): string {
  const way = names.map(name => `"${[...Buffer.from(name)].map(byte => `\\${String(byte).padStart(3, '0')}`).join('')}"`).join(', ');
  return `local item = game:GetService("${place}")
for _, name in ipairs({${way}}) do
    item = item and item:FindFirstChild(name)
end
if not item then return "missing" end
local all = item:GetDescendants()
if #all > 5000 then return "many" end
table.insert(all, item)
local function near(value) return math.round(value * 10000) / 10000 end
local parts, others, count = {}, {}, 0
for _, part in ipairs(all) do
    if part:IsA("BasePart") and part.Transparency < 0.95 then
        local shape = "other"
        if not part:FindFirstChildWhichIsA("DataModelMesh") then
            if part:IsA("WedgePart") then shape = "Wedge" elseif part:IsA("Part") then shape = part.Shape.Name end
        end
        if shape == "Block" or shape == "Ball" or shape == "Cylinder" or shape == "Wedge" then
            count += 1
            if count <= ${PARTS_MOST} then
                local size, frame = part.Size, {part.CFrame:GetComponents()}
                for index, value in ipairs(frame) do frame[index] = near(value) end
                table.insert(parts, {part.Name, shape, {near(size.X), near(size.Y), near(size.Z)}, frame, part.Color:ToHex(), part.Material.Name, near(part.Transparency)})
            end
        else
            others[part.ClassName] = (others[part.ClassName] or 0) + 1
        end
    end
end
local front = (item:IsA("PVInstance") and item:GetPivot() or CFrame.identity).LookVector
return game:GetService("HttpService"):JSONEncode({name = item.Name, count = count, parts = parts, others = others, front = {near(front.X), near(front.Y), near(front.Z)}})`;
}

/** A model that an agent built in the game out of parts. An error says in the words of the agent why there is none. */
export async function readStudioModel(run: RunLuau, path: unknown): Promise<{ name: string; model: string }> {
  // Agents also write it the way Luau does.
  const [place, ...rest] = typeof path === 'string' ? (path.includes('/') ? path : path.replaceAll('.', '/')).replace(/^game\//, '').split('/') : [], names = studioPathNames(['Workspace', ...rest].join('/'));
  if (!place || !PLACES.includes(place) || !names) throw new Error(WHERE);
  const said = await run(program(place, names));
  if (said === 'missing') throw new Error(`There is nothing at ${[place, ...names].join('/')}. ${WHERE}`);
  if (said === 'many') throw new Error(`This is too large to be shown in Branchloom. Take a single model, not a whole area. ${AS_IT_IS}`);
  const { name, count, parts, others, front } = answered(said), kinds = Object.entries(others);
  if (kinds.length) throw new Error(`Branchloom can only show plain parts, and this model also has ${kinds.map(([kind, many]) => `${many} × ${kind}`).join(', ')}. ${AS_IT_IS}`);
  if (count > PARTS_MOST) throw new Error(`This model has ${count} parts, and Branchloom shows at most ${PARTS_MOST}. ${AS_IT_IS}`);
  if (!count) throw new Error(`There are no visible parts in it. ${WHERE}`);
  // Turned back to how it was built. A main part that lies on its back says nothing about where the front is.
  const [x, y, z] = front, angle = Math.abs(y) < 0.7 ? Math.atan2(-x, -z) : 0, sin = Math.sin(angle), cos = Math.cos(angle), straight = ([a, b, c]: Vec): Vec => [cos * a - sin * c, b, sin * a + cos * c];
  const [far] = parts, model = checkedParts(fromStudio(parts.map(({ frame, ...part }) => {
    const columns = [3, 4, 5].map(at => straight([frame[at]!, frame[at + 3]!, frame[at + 6]!]));
    return { ...part, at: straight([0, 1, 2].map(axis => frame[axis]! - far!.frame[axis]!) as Vec), rows: [0, 1, 2].map(row => columns.map(column => column[row]!) as Vec) };
  })), PARTS_MOST), text = writeModel(model), short = text.length > MODEL_LENGTH ? writeModel(model.map(part => ({ ...part, name: 'Part' }))) : text;
  if (short.length > MODEL_LENGTH) throw new Error(`This model is too large to be shown in Branchloom. ${AS_IT_IS}`);
  return { name, model: short };
}

interface Answered { name: string; count: number; parts: { called: string; shape: ModelShape; size: Vec; frame: number[]; color: string; look: ModelLook }[]; others: Record<string, number>; front: Vec }
/** An empty list of Luau may come as an empty object, and the other way round. */
function answered(said: string): Answered {
  try {
    const { name, count, parts, others, front } = JSON.parse(said) as { name: string; count: number; parts: [string, string, Vec, number[], string, string, number][]; others: Record<string, number>; front: Vec };
    if (typeof count !== 'number' || front.length !== 3) throw new Error('incomplete');
    return { name: creationLine(name.trim().slice(0, CREATION_NAME) || 'Model', CREATION_NAME), count, others, front, parts: (Array.isArray(parts) ? parts : []).map(([called, shape, size, frame, color, material, clear]) => {
      if (!shapes[shape] || frame.length !== 12) throw new Error('incomplete');
      return { called: called.trim() || 'Part', shape: shapes[shape], size: size.map(value => Math.max(THIN, value)) as Vec, frame, color: `#${color}`, look: lookOf(material, clear) };
    }) };
  } catch { throw new Error(`This model could not be read. ${AS_IT_IS}`); }
}
