import type { LanguagePreference } from '../language';
import type { ThemePreference } from '../theme';

type NewTheme = Exclude<ThemePreference, 'light' | 'stone' | 'dark' | 'ink'>;
interface ThemeCopy {
  light: string; dark: string;
  system: string; systemHint: string;
  back: string;
  names: Record<NewTheme, [name: string, hint: string]>;
  /** The same example card in every preview. */
  card: { title: string; text: string; state: string };
}

export const themeCopy: Record<LanguagePreference, ThemeCopy> = {
  de: {
    light: 'Hell', dark: 'Dunkel',
    system: 'Hell und dunkel wie das Betriebssystem',
    systemHint: 'Du wählst dann ein helles und ein dunkles Design. Branchloom wechselt mit.',
    back: 'Vorherige Auswahl wiederherstellen',
    names: { mist: ['Nebel', 'Kühles Papier'], umber: ['Umbra', 'Warmes Dunkelbraun'], slate: ['Schiefer', 'Kühles Blaugrau'] },
    card: { title: 'Suche verbessern', text: 'Treffer nach Projekt ordnen.', state: 'Bereit' },
  },
  en: {
    light: 'Light', dark: 'Dark',
    system: 'Light and dark as in the operating system',
    systemHint: 'You then choose one light and one dark theme. Branchloom switches along.',
    back: 'Restore previous choice',
    names: { mist: ['Mist', 'Cool paper'], umber: ['Umber', 'Warm dark brown'], slate: ['Slate', 'Cool blue-gray'] },
    card: { title: 'Improve search', text: 'Sort results by project.', state: 'Ready' },
  },
  fr: {
    light: 'Clair', dark: 'Sombre',
    system: 'Clair ou sombre comme le système',
    systemHint: 'Vous choisissez alors un thème clair et un thème sombre. Branchloom change en même temps.',
    back: 'Rétablir le choix précédent',
    names: { mist: ['Brume', 'Papier froid'], umber: ['Ombre', 'Brun chaud'], slate: ['Ardoise', 'Gris bleu froid'] },
    card: { title: 'Améliorer la recherche', text: 'Trier par projet.', state: 'Disponible' },
  },
  'zh-CN': {
    light: '浅色', dark: '深色',
    system: '跟随操作系统切换浅色和深色',
    systemHint: '分别选择一个浅色主题和一个深色主题，Branchloom 会随系统切换。',
    back: '恢复之前的选择',
    names: { mist: ['薄雾', '冷色纸张'], umber: ['赭石', '暖深褐'], slate: ['石板', '冷蓝灰'] },
    card: { title: '改进搜索', text: '按项目排列结果。', state: '就绪' },
  },
  ru: {
    light: 'Светлые', dark: 'Тёмные',
    system: 'Светлая или тёмная тема, как в системе',
    systemHint: 'Вы выбираете одну светлую и одну тёмную тему. Branchloom переключается вместе с системой.',
    back: 'Вернуть прежний выбор',
    names: { mist: ['Туман', 'Холодная бумага'], umber: ['Умбра', 'Тёплый коричневый'], slate: ['Сланец', 'Холодный серо-синий'] },
    card: { title: 'Улучшить поиск', text: 'Сортировать по проекту.', state: 'Готово' },
  },
};
