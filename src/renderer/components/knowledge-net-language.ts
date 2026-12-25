import type { NetHubKind } from '../knowledge-net';
import type { LanguagePreference } from '../language';
import { atlasText, type AtlasText } from './knowledge-atlas-language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });

/** What the net calls differently from the map. Everything else reads the same. */
const texts: Partial<Record<AtlasText, ReturnType<typeof line>>> = {
  map: line('Netz', 'Network', 'Réseau', '关系网', 'Сеть'),
  mapOf: line('Wissensnetz des Projekts', 'Knowledge network of the project', 'Réseau des connaissances du projet', '项目知识网络', 'Сеть знаний проекта'),
  controls: line('Netz einstellen', 'Set up the network', 'Régler le réseau', '设置关系网', 'Настроить сеть'),
  topics: line('Verbunden über', 'Connected by', 'Reliées par', '关联依据', 'Связаны через'),
  noHits: line('Kein Treffer im Netz', 'Nothing found in the network', 'Aucun résultat dans le réseau', '关系网中没有匹配项', 'В сети ничего не найдено'),
  empty: line('Noch ist das Netz leer', 'The network is still empty', 'Le réseau est encore vide', '关系网还是空的', 'Сеть пока пуста'),
  keys: line('Pfeiltasten wechseln den Punkt, Eingabe wählt ihn, Plus und Minus zoomen.', 'Arrow keys move between points, Enter chooses one, plus and minus zoom.',
    'Les flèches changent de point, Entrée le choisit, plus et moins zooment.', '方向键切换点，回车键选择，加减号缩放。', 'Стрелки переключают точки, Enter выбирает, плюс и минус меняют масштаб.'),
};
export const netText = (language: LanguagePreference, key: AtlasText, value?: string | number) => texts[key]?.[language] ?? atlasText(language, key, value);

const hubs: Record<NetHubKind, [one: ReturnType<typeof line>, many: ReturnType<typeof line>]> = {
  topic: [line('Thema', 'Topic', 'Thème', '主题', 'Тема'), line('Bereiche und Labels', 'Areas and labels', 'Domaines et étiquettes', '领域和标签', 'Области и метки')],
  words: [line('Gemeinsames Wort', 'Shared word', 'Mot commun', '共同用词', 'Общее слово'), line('Gemeinsame Wörter', 'Shared words', 'Mots communs', '共同用词', 'Общие слова')],
  column: [line('Spalte', 'Column', 'Colonne', '列', 'Колонка'), line('Spalten', 'Columns', 'Colonnes', '列', 'Колонки')],
  person: [line('Mitglied', 'Member', 'Membre', '成员', 'Участник'), line('Mitglieder', 'Members', 'Membres', '成员', 'Участники')],
};
export const hubName = (language: LanguagePreference, kind: NetHubKind) => hubs[kind][0][language];
export const hubNames = (language: LanguagePreference, kind: NetHubKind) => hubs[kind][1][language];
