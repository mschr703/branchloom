import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const texts = {
  open: line('Was ist neu', 'What’s new', 'Quoi de neuf', '新功能', 'Что нового'),
  now: line('Das ist neu in dieser Version.', 'This is new in this version.', 'Voici ce que cette version apporte.', '此版本的新内容。', 'Вот что нового в этой версии.'),
  since: line('Das ist neu ab Version {version}.', 'This is new as of version {version}.', 'Voici les nouveautés à partir de la version {version}.', '以下为 {version} 版起的新内容。', 'Вот что нового начиная с версии {version}.'),
  close: line('Schließen', 'Close', 'Fermer', '关闭', 'Закрыть'),
};

export const whatsNewText = (language: LanguagePreference) => (key: keyof typeof texts) => texts[key][language];
