import type { ProjectCheckStep } from '../shared/project-check';

/** Only escaped data can precede this fixed, client-only probe. No globals, scripts, remotes or game
 * properties are written. No screen text, player names or console output are returned. */
export function studioCheckProbe({ action, target, expected }: ProjectCheckStep) {
  const values = JSON.stringify([action, target, expected]);
  const bytes = Array.from(Buffer.from(values), byte => '\\' + String(byte).padStart(3, '0')).join('');
  return 'local data = "' + bytes + '"\n' + PROBE;
}

const PROBE = String.raw`
local http = game:GetService("HttpService")
local action, target, expected = table.unpack(http:JSONDecode(data))
local function answer(state, path, camera, distance, score, reason)
    return http:JSONEncode({state=state,path=path,camera=camera,distance=distance,score=score,reason=reason,age=time()})
end
local run = game:GetService("RunService")
local players = game:GetService("Players")
if not run:IsStudio() or not run:IsClient() or not run:IsRunning() or
    game.PlaceId ~= 0 or game.GameId ~= 0 or #players:GetPlayers() > 1 then
    return answer("foreign")
end
local player, camera = players.LocalPlayer, workspace.CurrentCamera
if not player or not camera or camera.ViewportSize.X < 2 or camera.ViewportSize.Y < 2 then
    return answer("loading")
end
local function pose()
    local frame = camera.CFrame
    local p, look, up = frame.Position, frame.LookVector, frame.UpVector
    return {p.X,p.Y,p.Z,look.X,look.Y,look.Z,up.X,up.Y,up.Z,camera.FieldOfView}
end
if action == "camera" then
    if target ~= "" and target ~= "changed" and target ~= camera.CameraType.Name then return answer("miss") end
    return answer("hit",nil,pose())
end
local character = player.Character
if action == "seated" or action == "standing" then
    local human = character and character:FindFirstChildOfClass("Humanoid")
    if not human or not character:IsDescendantOf(workspace) or human.Health <= 0 then return answer("loading") end
    local seat = human.SeatPart
    if action == "seated" then
        if human.Sit and seat and seat:IsDescendantOf(workspace) and (target == "" or target == seat.Name) then return answer("hit") end
    elseif not seat and not human.Sit and not human.PlatformStand and human.FloorMaterial ~= Enum.Material.Air then
        return answer("hit")
    end
    return answer("miss")
end

-- Visit siblings before distant scenery. Once a named model is found, check its
-- parts first. All branches share one budget, including equal names and children.
if action == "moving" or action == "visiblePart" then
    local motion = action == "moving"
    local tracked, candidates = {}, {}
    local count, incomplete, matched = 0, false, false
    local function limited(reason)
        return answer("limit",nil,nil,nil,nil,reason)
    end
    local function visiblePoint(part)
        if part.Transparency >= 1 or part.LocalTransparencyModifier >= 1 then return false end
        local point, onScreen = camera:WorldToViewportPoint(part.Position)
        if onScreen and point.Z > 0 then return true end
        -- A centre outside the viewport does not rule out a clipped edge.
        -- Bound the part by a camera-aligned cube at its widest viewing plane.
        local radius = part.Size.Magnitude * 0.5
        if not incomplete and point.Z + radius > 0 then
            local frame, size = camera.CFrame, camera.ViewportSize
            local far = part.Position + frame.LookVector * radius
            local diagonal = (frame.RightVector - frame.UpVector) * radius
            local lo = camera:WorldToViewportPoint(far - diagonal)
            local hi = camera:WorldToViewportPoint(far + diagonal)
            if lo.X <= size.X and hi.X >= 0 and lo.Y <= size.Y and hi.Y >= 0 then incomplete = true end
        end
        return false
    end
    local function collect()
        local queue, focus, nextIndex = {{workspace,0}}, {}, 1
        while #focus > 0 or nextIndex <= #queue do
            local row = table.remove(focus)
            if not row then
                row = queue[nextIndex]
                nextIndex += 1
            end
            local parent, depth, owner = row[1], row[2], row[3]
            if depth > 64 then
                incomplete = true
                continue
            end
            for _,item in parent:GetChildren() do
                if count >= 16000 then incomplete = true; return end
                count += 1
                if count % 800 == 0 then task.wait() end
                local part = item:IsA("BasePart")
                local named = item.Name == target and (part or item:IsA("Model"))
                local source = named and item or owner
                if named then matched = true end
                if motion and named then
                    if #tracked >= 128 then incomplete = true; return end
                    table.insert(tracked,{item,item:GetPivot().Position})
                elseif not motion and part and source and visiblePoint(item) then
                    table.insert(candidates,{item,source,(item.Position-camera.CFrame.Position).Magnitude})
                end
                -- Only a model may delegate visibility to its descendants.
                local model = named and not part and item or owner
                table.insert(not motion and model and focus or queue,{item,depth+1,model})
            end
        end
    end
    if target == "" then
        if not character or not character:IsDescendantOf(workspace) then return answer("loading") end
        table.insert(tracked,{character,character:GetPivot().Position})
    else
        collect()
        if not matched then
            if incomplete then return limited("incomplete") end
            return answer("miss",nil,nil,nil,nil,"missing")
        end
    end
    if workspace.CurrentCamera ~= camera then return answer("loading") end
    if motion then
        task.wait(0.45)
        for _,sample in tracked do
            local item = sample[1]
            local same = target == "" and item == player.Character or target ~= "" and item.Name == target
            if same and item:IsDescendantOf(workspace) then
                local distance = (item:GetPivot().Position - sample[2]).Magnitude
                if distance >= 0.1 then return answer("hit",nil,nil,distance) end
            else
                incomplete = true
            end
        end
        if incomplete then return limited("motion") end
        return answer("miss")
    end

    -- Spend the ray budget on nearby parts. A ray that could not be completed
    -- is not evidence that the object is hidden. Another clear ray can still prove it.
    table.sort(candidates,function(a,b) return a[3] < b[3] end)
    local rays, blocked, layers = 0, false, false
    for _,candidate in candidates do
        local part, owner = candidate[1], candidate[2]
        if owner.Name ~= target or not owner:IsDescendantOf(workspace)
            or (part ~= owner and not part:IsDescendantOf(owner)) then
            incomplete = true
            continue
        end
        if not visiblePoint(part) then continue end
        local origin = camera.CFrame.Position
        local direction = part.Position - origin
        if direction.Magnitude > 15000 then incomplete = true; continue end
        local params, skip = RaycastParams.new(), {}
        for pass = 1,4 do
            if rays >= 64 then return limited("rays") end
            rays += 1
            params.ExcludeInstances = skip
            local hit = workspace:Raycast(origin, direction, params)
            if not hit or hit.Instance == part then return answer("hit") end
            local other = hit.Instance
            if other:IsA("Terrain") or (other.Transparency < 0.8 and other.LocalTransparencyModifier < 0.8) then
                -- A nearer face of this same model proves visibility too. A sibling
                -- cannot stand in for a specific part or a different model.
                if owner:IsA("Model") and other:IsA("BasePart") and other:IsDescendantOf(owner) then
                    return answer("hit")
                end
                blocked = true
                break
            end
            if pass == 4 then layers = true end
            table.insert(skip,other)
        end
    end
    if layers then return limited("layers") end
    if incomplete then return limited(blocked and "occluded" or "outside") end
    return answer("miss")
end

local gui = player:FindFirstChildOfClass("PlayerGui")
if not gui then return answer("loading") end
local function shown(item)
    local screen = item:FindFirstAncestorOfClass("ScreenGui")
    if not screen or not screen.Enabled then return false end
    local size = item.AbsoluteSize
    if size.X < 1 or size.Y < 1 then return false end
    local center = item.AbsolutePosition + size * 0.5
    local origin = game:GetService("GuiService"):GetGuiInset()
    local view = center + origin
    if view.X < 0 or view.Y < 0 or view.X >= camera.ViewportSize.X or view.Y >= camera.ViewportSize.Y then return false end
    local node = item
    while node ~= gui do
        if not node then return false end
        if node:IsA("GuiObject") then
            if not node.Visible or (node:IsA("CanvasGroup") and node.GroupTransparency >= 1) then return false end
            if action == "click" and not node.Interactable then return false end
        end
        node = node.Parent
    end
    -- PlayerGui and AbsolutePosition use the same inset-relative coordinates.
    for _,top in gui:GetGuiObjectsAtPosition(math.floor(center.X), math.floor(center.Y)) do
        if top == item then return true end
        if top:IsA("GuiButton") or top:IsA("TextBox") or top.Active or not top:IsDescendantOf(item) then return false end
    end
    return false
end
local function label(item)
    if not (item:IsA("TextLabel") or item:IsA("TextButton")) or item.TextTransparency >= 1
        or not item.TextFits or item.TextBounds.X <= 0 or item.TextBounds.Y <= 0 then return "" end
    local text = item.ContentText
    if #text > 4096 then return "" end
    if item.MaxVisibleGraphemes >= 0 then
        local n = 0
        for first in utf8.graphemes(text) do
            if n == item.MaxVisibleGraphemes then return string.sub(text,1,first-1) end
            n += 1
        end
    end
    return text
end
-- Exact numeric score assertions must not match the tail of a larger value. On a
-- mismatch return only one unambiguous bounded integer, never the surrounding text.
local exact = string.sub(expected,1,1) == "="
if exact then expected = string.sub(expected,2) end
local points, unit = string.match(expected,"^(%d+) ([%a%.]+)$")
if points and (#points > 6 or #unit > 16) then points = nil end
local function matches(item)
    if target == "" or target == item.Name then return true end
    if not string.find(target, ".", 1, true) then return false end
    local path = {}
    local cursor = item
    while cursor and cursor ~= gui and #path < 16 do
        if string.find(cursor.Name,".",1,true) then return false end
        table.insert(path,1,cursor.Name)
        cursor = cursor.Parent
    end
    return cursor == gui and table.concat(path,".") == target
end
local score, ambiguous
local items, found = gui:GetDescendants(), nil
if #items > 2048 then return answer("limit",nil,nil,nil,nil,"gui") end
for _,item in items do
    if item:IsA("GuiObject") then
        local text = label(item)
        if action == "text" then
            if matches(item) and text ~= "" then
                if points then
                    local digits, suffix = string.match(text,"^(%d+) ([%a%.]+)$")
                    if digits and suffix == unit and shown(item) then
                        if digits == points then return answer("hit") end
                        if #digits > 6 or (score ~= nil and score ~= tonumber(digits)) then ambiguous = true end
                        if #digits <= 6 then score = tonumber(digits) end
                    end
                elseif (exact and text == expected or not exact and string.find(text,expected,1,true)) and shown(item) then
                    return answer("hit")
                end
            end
        elseif item.Name == target or text == target then
            local drawn = text ~= "" or item.BackgroundTransparency < 1 or
                ((item:IsA("ImageButton") or item:IsA("ImageLabel")) and item.Image ~= "" and item.ImageTransparency < 1)
            if drawn and shown(item) then
                if action == "visible" then return answer("hit") end
                if item:IsA("GuiButton") and item.Active then
                    if found then return answer("ambiguous") end
                    found = item
                end
            end
        end
    end
end
if not found then return answer("miss",nil,nil,nil,not ambiguous and score or nil) end
-- Reject ambiguous sibling names, including hidden ones. Studio resolves names again when
-- clicking. Never substitute coordinates or a path supplied by the plan.
local names = {}
while found ~= player do
    if not found or #names >= 16 or #found.Name > 80 or not string.match(found.Name,"^[%a_][%w_]*$") then return answer("blocked") end
    local parent = found.Parent
    if not parent then return answer("blocked") end
    for _,sibling in parent:GetChildren() do
        if sibling ~= found and sibling.Name == found.Name then return answer("blocked") end
    end
    table.insert(names,1,found.Name)
    found = parent
end
return answer("hit","LocalPlayer."..table.concat(names,"."),pose())
`;
