import { studioPathNames } from '../shared/result-models';

/** Only generated, fixed-width decimal byte escapes can enter the read-only program.
 * Studio names, source text, file paths and card details are never inserted as code. */
export function studioPreviewScript(path: string) {
  const names = studioPathNames(path);
  if (!names) throw Error('Invalid Studio path');
  const literals = names.map(name => '"' + Array.from(Buffer.from(name, 'utf8'),
    byte => '\\' + String(byte).padStart(3, '0')).join('') + '"');
  return 'local path = {' + literals.join(',') + '}\n' + READ_STUDIO_MODELS;
}

const READ_STUDIO_MODELS = String.raw`
local folder = workspace
for _,name in ipairs(path) do
    local match
    local children = folder:GetChildren()
    if #children > 8192 then return "invalid" end
    for _,child in ipairs(children) do
        if child.Name == name then
            if match then return "missingPath" end
            match = child
        end
    end
    if not match then return "missingPath" end
    folder = match
end
local http = game:GetService("HttpService")
local models, count, skippedModels, missingTextures = {}, 0, 0, 0
local remainingFaces, remainingPixels = 12000, 65536
local function compact(n)
    assert(math.abs(n) <= 1000000)
    return math.round(n * 10000) / 10000
end
local function append(a, ...)
    for i=1,select("#",...) do table.insert(a,compact((select(i,...)))) end
end
local function readMesh(part)
    -- Only inspect in-memory editable content. Do not fetch assets, publish, or request new permissions.
    local mesh = part.MeshContent.Object
    if not mesh or not mesh:IsA("EditableMesh") then return nil end
    local faces = mesh:GetFaces()
    if #faces == 0 or #faces > remainingFaces then return nil end
    remainingFaces -= #faces
    local positions, uv, hasUV = {}, {}, true
    local size,center = mesh:GetSize(),mesh:GetCenter()
    local scale = part.Size / Vector3.new(math.max(size.X,0.00001),math.max(size.Y,0.00001),math.max(size.Z,0.00001))
    for _,face in ipairs(faces) do
        local verts = mesh:GetFaceVertices(face)
        local tex = mesh:GetFaceUVs(face)
        assert(#verts==3)
        for i,v in ipairs(verts) do
            local p = (mesh:GetPosition(v)-center)*scale
            append(positions,p.X,p.Y,p.Z)
            if tex[i] then
                local t = mesh:GetUV(tex[i])
                append(uv,t.X,t.Y)
            else hasUV = false end
        end
    end
    local data = {positions=positions}
    local ok, complete = pcall(function()
        if part:FindFirstChildWhichIsA("SurfaceAppearance") then return false end
        local content = part.TextureContent
        if content.SourceType == Enum.ContentSourceType.None then return true end
        local image = content.Object
        if not hasUV or not image or not image:IsA("EditableImage") then return false end
        local dim = image.Size
        local n = dim.X*dim.Y
        if n>remainingPixels then return false end
        remainingPixels -= n
        local bytes = image:ReadPixelsBuffer(Vector2.zero,dim)
        local pixels = {}
        for i=0,4*n-1 do pixels[i+1]=buffer.readu8(bytes,i) end
        data.uv,data.pixels,data.width,data.height=uv,pixels,dim.X,dim.Y
        return true
    end)
    if not ok or not complete then missingTextures+=1 end
    return data
end
local function readModel(root)
    local pivot = root:GetPivot()
    local parts,skipped,visible = {},0,false
    local function read(part)
        count+=1
        assert(count<=256,"Too many parts")
        local shape,mesh
        if part.ClassName=="MeshPart" then
            local ok,data=pcall(readMesh,part)
            if ok and data then shape,mesh="Mesh",data end
        elseif part.ClassName=="Part" and not part:FindFirstChildWhichIsA("DataModelMesh") then
            shape=part.Shape.Name
            if part:FindFirstChildWhichIsA("Decal") then missingTextures+=1 end
        end
        if shape~="Block" and shape~="Cylinder" and shape~="Ball" and shape~="Mesh" then skipped+=1 return end
        local cf={part.CFrame:GetComponents()}
        cf[1]-=pivot.X
        cf[2]-=pivot.Y
        cf[3]-=pivot.Z
        for i,v in ipairs(cf) do cf[i]=compact(v) end
        local s,c=part.Size,part.Color
        local alpha=compact(part.Transparency)
        visible = visible or alpha<1
        table.insert(parts,{shape=shape,mesh=mesh,cf=cf,transparency=alpha,
            size={compact(s.X),compact(s.Y),compact(s.Z)},
            color={math.round(c.R*255),math.round(c.G*255),math.round(c.B*255)}})
    end
    if root:IsA("BasePart") then read(root)
    else
        local children = root:GetDescendants()
        assert(#children<=2048,"Too many children")
        for _,child in ipairs(children) do if child:IsA("BasePart") then read(child) end end
    end
    if visible then table.insert(models,{name=root.Name,parts=parts,skipped=skipped})
    else skippedModels+=1 end
end
if folder:IsA("Model") or folder:IsA("BasePart") then
    readModel(folder)
elseif folder:IsA("Folder") then
    for _,child in ipairs(folder:GetChildren()) do
        if child:IsA("Model") or child:IsA("BasePart") then
            assert(#models+skippedModels<16,"Too many models")
            readModel(child)
        elseif child:IsA("Folder") then
            skippedModels+=1
        end
    end
end
local json = http:JSONEncode({models=models,skippedModels=skippedModels,missingTextures=missingTextures})
if #json<90000 then return json end
local codec = game:GetService("EncodingService")
local compressed = codec:CompressBuffer(buffer.fromstring(json),Enum.CompressionAlgorithm.Zstd,3)
return "zstd:"..buffer.tostring(codec:Base64Encode(compressed))
`;
