import type { RoleScope } from './custom-roles';

export const promptIcons = ['note','idea','check','question','code'] as const;
export const promptFields = ['project','card','selection'] as const;
export type PromptField = typeof promptFields[number];
export type PersonalPrompt = {id:string; name:string; icon:typeof promptIcons[number]; message:string; favorite:boolean};
export type PromptValues = {card?:string; selection?:string};
export type PersonalPromptLibrary = { revision:string | null; prompts:PersonalPrompt[] };
export type PersonalPromptRequest = RoleScope & (
  { action:'read' } |
  { action:'save'; revision:string|null; prompt:Omit<PersonalPrompt,'id'> & {id?:string} } |
  { action:'delete'; revision:string; id:string; confirmed:true } |
  { action:'prepare'; revision:string; id:string; values:PromptValues }
);
export type PersonalPromptResult = { library:PersonalPromptLibrary } | { text:string } | { error:'offline' } |
  { error:'invalid'|'changed'|'unsafe'|'unavailable'|'full' };
export const personalPromptLimit = 50;
export const promptNameLimit = 60;
export const promptTextLimit = 600;

const variable = /\{(project|card|selection)\}/g;
export function validPromptText(text:string) {
  return typeof text==='string' && !!text.trim() && text.length <= promptTextLimit &&
    !/\$\{/.test(text) && !/[\x00-\x08\x0b-\x1f\x7f{}]/.test(text.replace(variable,''));
}

/** Render literal values once. Text in a supplied value never triggers a lookup or another substitution. */
export function promptPreview(message:string, project:string, values:PromptValues) {
  const missing = new Set<PromptField>();
  const text = message.replace(variable, (match:string, key:PromptField) => {
    const value = (key==='project' ? project : values[key])?.trim();
    if (!value) missing.add(key);
    return value || match;
  }).trim();
  return {text,missing:[...missing],valid:validPromptText(message) && !missing.size && text.length<=promptTextLimit};
}
