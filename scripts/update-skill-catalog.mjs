import { readFile, writeFile } from 'node:fs/promises';

// Takes over the current library before a release: node scripts/update-skill-catalog.mjs <library.json from branchloom-plugins>
const source = process.argv[2];
if (!source) throw new Error('Usage: node scripts/update-skill-catalog.mjs <library.json>');
const target = new URL('../src/main/skill-catalog-data.ts', import.meta.url);
const { format, number, skills, packs, collections, plugins, releases = [], withdrawn } = JSON.parse(await readFile(source, 'utf8'));
if (format !== 1 || !Number.isSafeInteger(number) || number < 1 || !Array.isArray(releases)) throw new Error('This library has a format this version does not know.');
const [head] = (await readFile(target, 'utf8')).split('export const');
const list = (name, items) => `  ${name}: [${items.length ? `\n${items.map(item => `    ${JSON.stringify(item)},\n`).join('')}  ` : ''}],\n`;
await writeFile(target, `${head}export const builtInSkillCatalog: SkillCatalog = {\n  format: 1,\n  number: ${number},\n${
  list('skills', skills)}${list('packs', packs)}${list('collections', collections)}${list('plugins', plugins)}${list('releases', releases)}  withdrawn: ${JSON.stringify(withdrawn)},\n};\n`);
