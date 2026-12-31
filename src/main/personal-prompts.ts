import { createHash, randomUUID } from 'node:crypto';
import { personalPromptLimit, promptIcons, promptNameLimit, promptPreview, promptTextLimit, validPromptText,
  type PersonalPrompt, type PersonalPromptLibrary, type PersonalPromptRequest, type PersonalPromptResult } from '../shared/personal-prompts';
import { isTeamSilence } from '../shared/team-outage';
import type { TeamPromptScope } from '../shared/team-prompts';
import { sensitivePromptText as sensitive } from './team-prompts-safety';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';
import type { TeamSecretStorage } from './team-secret-storage';

type Protection = Pick<TeamSecretStorage,'isAsyncEncryptionAvailable'|'encryptStringAsync'|'decryptStringAsync'>;
type Remote = Pick<TeamRemoteClient,'workspace'|'checkoutSession'>;
const uuid = (id:unknown) => typeof id==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
const unavailable = {error:'unavailable'} as const;
// Nobody refused anything. The text on screen may stay for the next attempt.
const offline = {error:'offline'} as const;
const changed = {error:'changed'} as const;
const invalid = {error:'invalid'} as const;
const unsafe = {error:'unsafe'} as const;

function libraryKey({ projectId, team }: PersonalPromptRequest) {
  return 'personal-prompts/v1/' + createHash('sha256').update(JSON.stringify([
    projectId, team?.workspaceId, team?.expectedMemberId,
  ])).digest('hex');
}

function checkedPrompt(value:PersonalPrompt):PersonalPrompt | undefined {
  if (!uuid(value.id) || typeof value.name!=='string' || !value.name.trim() || value.name.length>promptNameLimit ||
      /[\x00-\x1f\x7f{}]/.test(value.name) || !validPromptText(value.message) ||
      typeof value.favorite!=='boolean' || !promptIcons.includes(value.icon)) return;
  return {id:value.id,name:value.name.trim(),icon:value.icon,message:value.message.trim(),favorite:value.favorite};
}

/** Template bodies, names and favorites stay encrypted in the local app database. No resolved values are stored. */
export class PersonalPrompts {
  constructor(private store:StudioStore, private remote:Remote, private protection:Protection) {}

  private async context({projectId,team,action}:PersonalPromptRequest) {
    if (!uuid(projectId)) return;
    if (team===undefined) {
      // A project can join a team while the private library is being read or saved.
      const localName = () => this.store.db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(projectId)
        ? undefined : this.store.project(projectId).name;
      const project = localName();
      if (project===undefined) return;
      return {project,verify:async () => localName()===project};
    }
    if (!team || !uuid(team.workspaceId) || !uuid(team.expectedMemberId)) return;
    const {workspaceId,expectedMemberId} = team;
    const session = await this.remote.checkoutSession(workspaceId);
    if (session.memberId!==expectedMemberId) return;
    const write = action==='save' || action==='delete';
    // Send only the team identity. Neither prompt definitions nor substitution values reach the coordinator.
    const activeProjectName = async () => {
      const workspace = await this.remote.workspace(workspaceId,session);
      const matches = workspace.projects.filter(p=>p.id===projectId);
      const project = matches[0];
      if (workspace.member.workspaceId!==workspaceId || workspace.member.id!==expectedMemberId ||
          workspace.member.revokedAt!==null || matches.length!==1 || !project || project.archived) return;
      // Managing private templates only requires project access. Preparing a draft still requires all three rights.
      if (!write && action!=='read' && (project.canStartAgent!==true || project.canManageTask!==true ||
          project.canAcceptPlan!==true)) return;
      return project.name;
    };
    const project = await activeProjectName();
    if (project===undefined) return;
    return {project,verify:async (stage:'decrypted'|'encrypted') => {
      // Recheck the coordinator just before returning data or committing a write, and the session at both stages.
      const finalCheck = stage==='encrypted' || !write;
      if (finalCheck && await activeProjectName()!==project) return false;
      const current = await this.remote.checkoutSession(workspaceId,session);
      return current.memberId===expectedMemberId && current.fingerprint===session.fingerprint;
    }};
  }

  private async read(key:string, raw:string | undefined):Promise<PersonalPromptLibrary | undefined> {
    if (raw===undefined) return {revision:null,prompts:[]};
    if (typeof raw!=='string' || raw.length>1_000_000) return;
    const encrypted = Buffer.from(JSON.parse(raw),'base64');
    const {result} = await this.protection.decryptStringAsync(encrypted);
    const parsed = JSON.parse(result);
    if (parsed?.key!==key || !uuid(parsed.revision) || !Array.isArray(parsed.prompts) || parsed.prompts.length>personalPromptLimit) return;
    const prompts:PersonalPrompt[] = [];
    for (const item of parsed.prompts) {
      const prompt = checkedPrompt(item);
      if (!prompt || sensitive(prompt.name) || sensitive(prompt.message) || prompts.some(p=>p.id===prompt.id)) return;
      prompts.push(prompt);
    }
    return {revision:parsed.revision,prompts};
  }

  private stored(key: string) {
    return this.store.db.prepare('SELECT value_json FROM settings WHERE key=?').pluck().get(key) as string | undefined;
  }

  async teamCopy(scope: TeamPromptScope, id: string, revision: string) {
    const { projectId, workspaceId, expectedMemberId } = scope;
    const input = { projectId, team: { workspaceId, expectedMemberId }, action: 'read' } as const;
    const key = libraryKey(input);
    const raw = this.stored(key);
    const result = await this.handle(input);
    if ('error' in result) return result.error === 'offline' ? unavailable : result;
    if (!('library' in result) || result.library.revision !== revision || raw !== this.stored(key)) return changed;
    const saved = result.library.prompts.find(prompt => prompt.id === id);
    if (!saved) return changed;
    const { name, icon, message } = saved;
    return { prompt: { name, icon, message }, current: () => raw === this.stored(key) };
  }

  async handle(request:PersonalPromptRequest):Promise<PersonalPromptResult> {
    try {
      const target = await this.context(request);
      if (!target || !await this.protection.isAsyncEncryptionAvailable()) return unavailable;
      const key = libraryKey(request);
      const get = () => this.stored(key);
      const raw = get();
      const library = await this.read(key,raw);
      if (!library || !await target.verify('decrypted')) return unavailable;
      if (raw!==get()) return changed;
      if (request.action==='read') return {library};
      if (request.revision!==library.revision) return changed;
      const prompts = library.prompts;
      if (request.action==='prepare') {
        const prompt = prompts.find(p=>p.id===request.id);
        if (!prompt) return changed;
        if (!request.values || typeof request.values!=='object' || Array.isArray(request.values) ||
            Object.entries(request.values).some(([field,value])=>!['card','selection'].includes(field) ||
              typeof value!=='string' || value.length>promptTextLimit || /[\x00-\x08\x0b-\x1f\x7f]/.test(value))) return invalid;
        const preview = promptPreview(prompt.message,target.project,request.values);
        if (!preview.valid) return invalid;
        return sensitive(preview.text) ? unsafe : {text:preview.text};
      }
      if (request.action==='save') {
        const id = request.prompt?.id;
        const prompt = checkedPrompt({...request.prompt,id:id===undefined ? randomUUID() : id});
        if (!prompt) return invalid;
        if (sensitive(prompt.name) || sensitive(prompt.message)) return unsafe;
        if (id!==undefined) {
          const index = prompts.findIndex(p=>p.id===id);
          if (index<0) return changed;
          prompts[index] = prompt;
        } else {
          if (prompts.length>=personalPromptLimit) return {error:'full'};
          prompts.push(prompt);
        }
      } else if (request.action==='delete' && request.confirmed===true) {
        const index = prompts.findIndex(p=>p.id===request.id);
        if (index<0) return changed;
        prompts.splice(index,1);
      } else return invalid;
      const next = {revision:randomUUID(),prompts};
      const sealed = await this.protection.encryptStringAsync(JSON.stringify({key,...next}));
      if (!await target.verify('encrypted')) return unavailable;
      const encoded = JSON.stringify(sealed.toString('base64'));
      // Recheck the exact encrypted record after asynchronous storage operations.
      const saved = raw===undefined
        ? this.store.db.prepare('INSERT INTO settings(key,value_json) VALUES (?,?) ON CONFLICT(key) DO NOTHING').run(key,encoded)
        : this.store.db.prepare('UPDATE settings SET value_json=? WHERE key=? AND value_json=?').run(encoded,key,raw);
      return saved.changes===1 ? {library:next} : changed;
    } catch (error) { return isTeamSilence(error) ? offline : unavailable; }
  }
}
