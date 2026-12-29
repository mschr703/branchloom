import { workBox, type WorkBox } from '../shared/build-area';
import { modelParts } from '../shared/block-model';
import { studioParts } from '../shared/block-model-roblox';

export interface Mount {
  frame: number[];
  source: 'Attachment' | 'BasePart';
  name: string;
  size: number[];
  lineage: string[];
  excluded?: (WorkBox & { name: string })[];
}

// Only read one selected point, its position and its parent chain. Never export the map or any source.
const readAnchor = `
-- The first selected floor fixes the frame. Further selections only shrink it.
local function selectionBox(obj, frame, detached)
  if not (obj:IsA("BasePart") or obj:IsA("Model") or obj:IsA("Folder")) then return nil end
  if (not detached and not obj:IsDescendantOf(workspace)) or #obj.Name > 128 then return nil end
  local low, high
  local objects = obj:IsA("BasePart") and {obj} or obj:GetDescendants()
  if #objects > 512 then return nil end
  for _, part in ipairs(objects) do
    if part:IsA("Terrain") then return nil end
    if part:IsA("BasePart") then
      local rel = frame:ToObjectSpace(part.CFrame)
      local half = part.Size / 2
      local radius = rel.RightVector:Abs()*half.X + rel.UpVector:Abs()*half.Y + rel.LookVector:Abs()*half.Z
      local a, b = rel.Position - radius, rel.Position + radius
      low = low and low:Min(a) or a
      high = high and high:Max(b) or b
    end
  end
  if not low then return nil end
  local at, size = (low+high)*0.5, high-low
  return {name=obj.Name, at={at.X,at.Y,at.Z}, size={size.X,size.Y,size.Z}}
end
local function selected(limited)
  local picked = game:GetService("Selection"):Get()
  local target = picked[1]
  if #picked > 13 or (not limited and #picked ~= 1) or not target or not target:IsDescendantOf(workspace) then return nil end
  if limited and not target:IsA("BasePart") then return nil end
  local frame, sz, kind
  if target.ClassName == "Attachment" and target.Parent:IsA("BasePart") then
    frame, sz, kind = target.WorldCFrame, target.Parent.Size, "Attachment"
  elseif target:IsA("BasePart") and not target:IsA("Terrain") then
    frame, sz, kind = target.CFrame * CFrame.new(0, target.Size.Y / 2, 0), target.Size, "BasePart"
  else return nil end
  local lineage, parent = {}, target
  while parent ~= workspace do
    if not parent or #lineage >= 32 or #parent.Name > 128 then return nil end
    table.insert(lineage, parent.ClassName .. ":" .. parent.Name)
    parent = parent.Parent
  end
  local excluded
  if #picked > 1 then
    excluded = {}
    for i=2,#picked do
      local box = selectionBox(picked[i],frame)
      if not box then return nil end
      table.insert(excluded, box)
    end
  end
  return {frame = {frame:GetComponents()}, source = kind, name = target.Name, excluded=excluded,
    size = {sz.X, sz.Y, sz.Z}, lineage = lineage}
end
`;

export const inspectMount = readAnchor + `
local anchor = selected()
if not anchor then return "NO_SELECTION" end
return game:GetService("HttpService"):JSONEncode(anchor)
`;

export const inspectArea = inspectMount.replace('local anchor = selected()', 'local anchor = selected(true)');

function numbers(value: unknown, length: number, max: number): value is number[] {
  return Array.isArray(value) && value.length === length && value.every(n => Number.isFinite(n) && Math.abs(n) <= max);
}

export function mountFrom(text: string): Mount | null {
  if (text.length > 12_000) return null;
  let a: Mount;
  try { a = JSON.parse(text); } catch { return null; }
  if (!a || !['Attachment', 'BasePart'].includes(a.source) || !numbers(a.frame, 12, 1_000_000) ||
    !numbers(a.size, 3, 4096) || !a.size.every(n => n > 0) || a.frame.slice(3).some(n => Math.abs(n) > 1.001) ||
    typeof a.name !== 'string' || a.name.length > 128 || !Array.isArray(a.lineage) || !a.lineage.length ||
    a.lineage.length > 32 || a.lineage.some(p => typeof p !== 'string' || p.length > 192)) return null;
  const excluded: NonNullable<Mount['excluded']> = [];
  if (a.excluded !== undefined) {
    if (a.source !== 'BasePart' || !Array.isArray(a.excluded) || !a.excluded.length || a.excluded.length > 12) return null;
    for (const item of a.excluded) {
      const box = workBox(item);
      if (!box || typeof item.name !== 'string' || item.name.length > 128) return null;
      excluded.push({ ...box, name: item.name });
    }
  }
  return { frame: a.frame, source: a.source, name: a.name, size: a.size, lineage: a.lineage,
    ...(excluded.length && { excluded }) };
}

const materials = { plain: 'SmoothPlastic', glow: 'Neon', glass: 'Glass', metal: 'Metal' };
const shapes = { block: 'Block', wedge: 'Wedge', ball: 'Ball', cylinder: 'Cylinder' };

// Encode as bytes in a Luau string literal. User and agent text can never close the literal.
const literal = (v: unknown) => '"' + Array.from(Buffer.from(JSON.stringify(v)),
  n => '\\' + String(n).padStart(3, '0')).join('') + '"';

export function mountScript(id: string, anchor: Mount, model: string, name: string, operation: 'add' | 'verify' | 'probe', limitHeight?: number,
  live?: { gameId: string; placeId: string }): string {
  if (live && (limitHeight === undefined || ![live.gameId, live.placeId].every(value =>
    typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value)))))
    throw new Error('Invalid team game');
  if (limitHeight !== undefined && (!Number.isInteger(limitHeight) || limitHeight < 1 || limitHeight > 2048))
    throw new Error('Invalid height');
  if (!/^[a-f0-9]{32}$/.test(id) || !mountFrom(JSON.stringify(anchor))) throw new Error('Invalid Studio placement');
  const parts = studioParts(modelParts(model)).map(({ called, shape, size, at, rows, color, look }) => ({
    name: called, shape: shapes[shape], size, frame: [...at, ...rows.flat()], color, material: materials[look],
    transparency: look === 'glass' ? 0.5 : 0,
  }));
  const compare = readAnchor + `
local H = game:GetService("HttpService")
local data = H:JSONDecode(${literal({ anchor, name, parts, limitHeight })})
local key = "${id}"
if game.PlaceId ~= ${live?.placeId ?? 0} or game.GameId ~= ${live?.gameId ?? 0} or not game:GetService("RunService"):IsEdit() then return "BLOCKED" end
local function same(a, b)
  if type(a) ~= type(b) then return false end
  if type(a) ~= "table" then return a == b end
  for k, v in pairs(a) do if not same(v, b[k]) then return false end end
  for k in pairs(b) do if a[k] == nil then return false end end
  return true
end
local tags = game:GetService("CollectionService")
local existing
for _, child in ipairs(tags:GetTagged("BranchloomAddition")) do
  if child:GetAttribute("BranchloomPlacement") == key then
    if existing then return "AMBIGUOUS" end
    existing = child
  end
end
local origin = CFrame.new(table.unpack(data.anchor.frame))
local function closeColor(a, b)
  return math.abs(a.R-b.R) < 0.005 and math.abs(a.G-b.G) < 0.005 and math.abs(a.B-b.B) < 0.005
end
local function matches(obj)
  if not obj:IsA("Model") or obj.Name ~= data.name or #obj:GetDescendants() ~= #data.parts then return false end
  local seen = {}
  for _, p in ipairs(obj:GetChildren()) do
    local i = p:GetAttribute("BranchloomPart")
    local spec = data.parts[i]
    if not spec or seen[i] or p.ClassName ~= "Part" or not p.Anchored or p.Name ~= spec.name
      or not p.CanCollide or not p.CanQuery or not p.CanTouch or p.CollisionGroup ~= "Default"
      or p.Shape.Name ~= spec.shape or p.Material.Name ~= spec.material or p.Transparency ~= spec.transparency
      or not closeColor(p.Color,Color3.fromHex(spec.color))
      or (p.Size - Vector3.new(table.unpack(spec.size))).Magnitude > 0.001 then return false end
    local dest = origin * CFrame.new(table.unpack(spec.frame))
    if (p.Position - dest.Position).Magnitude > 0.001 or (p.CFrame.LookVector - dest.LookVector).Magnitude > 0.001
      or (p.CFrame.UpVector - dest.UpVector).Magnitude > 0.001 then return false end
    seen[i] = true
  end
  return #obj:GetChildren() == #data.parts
end
if existing then return existing.Parent == workspace and matches(existing) and "PRESENT" or "EDITED" end
`;
  if (operation === 'verify') return compare + 'return "ABSENT"';
  const prepare = compare + `
if not same(selected(data.anchor.excluded ~= nil), data.anchor) then return "MOVED" end
local obj = Instance.new("Model")
obj.Name = data.name
obj:SetAttribute("BranchloomPlacement", key)
tags:AddTag(obj, "BranchloomAddition")
for i, spec in ipairs(data.parts) do
  local p = Instance.new("Part")
  p.Name, p.Anchored = spec.name, true
  p.CanCollide = true
  p.CanQuery = true
  p.CanTouch = true
  p.CollisionGroup = "Default"
  p.Shape, p.Material = Enum.PartType[spec.shape], Enum.Material[spec.material]
  p.Size, p.CFrame = Vector3.new(table.unpack(spec.size)), origin * CFrame.new(table.unpack(spec.frame))
  p.Color, p.Transparency = Color3.fromHex(spec.color), spec.transparency
  p:SetAttribute("BranchloomPart", i)
  p.Parent = obj
end
if not matches(obj) then obj:Destroy() return "INVALID" end
-- Recheck actual engine values after float conversion. The source selection grants
-- one additive operation. Its objects are never changed, even for an excluded area.
if data.limitHeight then
  local h = data.limitHeight
  local center, size = {0, h/2, 0}, {data.anchor.size[1], h, data.anchor.size[3]}
  for _, part in ipairs(obj:GetChildren()) do
    local actual = selectionBox(part, origin, true)
    if not actual then obj:Destroy() return "INVALID" end
    for axis=1,3 do
      if math.abs(actual.at[axis]-center[axis]) + actual.size[axis]/2 > size[axis]/2 then
        obj:Destroy()
        return "OUTSIDE"
      end
    end
    for _, box in ipairs(data.anchor.excluded or {}) do
      local apart = false
      for axis=1,3 do
        if math.abs(actual.at[axis]-box.at[axis]) > (box.size[axis]+actual.size[axis])/2 then apart=true end
      end
      if not apart then obj:Destroy() return "PROTECTED" end
    end
  end
end
local history = game:GetService("ChangeHistoryService")
${live ? `
-- The preview is never a lock on the world. Check the destination again immediately
-- before inserting. Existing objects are never deleted or moved by this operation.
local function clear()
  local picked = game:GetService("Selection"):Get()[1]
  if not picked or picked.ClassName ~= "Part" or picked.Shape ~= Enum.PartType.Block or not picked.Anchored then return false end
  -- In Edit mode even a visible wall can have CanQuery off or a collision group
  -- invisible to Default. Inspect bounds locally, once per attempt, not once per
  -- inserted part. No scene objects or their names leave Studio.
  local frame, size = obj:GetBoundingBox()
  local center, reach = frame.Position, size.Magnitude * 0.5
  local proposed = obj:GetChildren()
  local checks = 0
  for _, hit in ipairs(workspace:GetDescendants()) do
    if hit ~= picked and hit:IsA("BasePart") and not hit:IsA("Terrain") then
      local distance = (hit.Position - center).Magnitude
      if not (distance > reach + hit.Size.Magnitude * 0.5) then
        for _, part in ipairs(proposed) do
          checks += 1
          if checks > 65536 then return false end
          local rel = part.CFrame:ToObjectSpace(hit.CFrame)
          local half = hit.Size * 0.5
          local radius = rel.RightVector:Abs()*half.X + rel.UpVector:Abs()*half.Y + rel.LookVector:Abs()*half.Z
          local gap = rel.Position:Abs() - radius - part.Size * 0.5
          if not (gap.X > 0 or gap.Y > 0 or gap.Z > 0) then return false end
        end
      end
    end
  end
  return true
end
if not clear() then obj:Destroy() return "OCCUPIED" end
` : ''}
`;
  if (operation === 'probe') return prepare + 'obj:Destroy() return "CLEAR"';
  return prepare + `
-- Studio's Assistant can already have opened the undo recording for this exact tool call.
-- Never finish someone else's recording. If neither mechanism is available, make no change.
local recording
if not history:IsRecordingInProgress() then
  recording = history:TryBeginRecording("BranchloomPlacement", "Branchloom")
  if not recording then obj:Destroy() return "BUSY" end
end
-- Single append, with no yield and no writes to the selected object.
if not same(selected(data.anchor.excluded ~= nil), data.anchor) ${live ? 'or not clear()' : ''} then
  if recording then history:FinishRecording(recording, Enum.FinishRecordingOperation.Cancel) end
  obj:Destroy()
  return "MOVED"
end
local added = pcall(function() obj.Parent = workspace end)
if recording then history:FinishRecording(recording, added and Enum.FinishRecordingOperation.Commit or Enum.FinishRecordingOperation.Cancel) end
if not added then return "BLOCKED" end
return "ADDED"
`;
}
