import type { LanguagePreference } from '../language';

interface PerformanceCopy {
  title: string;
  motion: string; motionHint: string; motionSystem: string;
  graphics: string; graphicsHint: string; restart: string; failed: string;
}

export const performanceCopy: Record<LanguagePreference, PerformanceCopy> = {
  de: {
    title: 'Leistung',
    motion: 'Bewegung reduzieren',
    motionHint: 'Ansichten, Karten und Fenster wechseln ohne Animation. Gilt sofort.',
    motionSystem: 'Dein Betriebssystem reduziert Bewegung bereits. Branchloom richtet sich danach.',
    graphics: 'Grafikbeschleunigung verwenden',
    graphicsHint: 'Schalte sie aus, wenn das Bild flackert oder Teile der App leer bleiben.',
    restart: 'Gilt ab dem nächsten Start von Branchloom. Laufende Arbeit wird nicht unterbrochen.',
    failed: 'Die Einstellung konnte nicht gespeichert werden. Es bleibt bei der bisherigen.',
  },
  en: {
    title: 'Performance',
    motion: 'Reduce motion',
    motionHint: 'Views, cards and dialogs change without animation. Applies right away.',
    motionSystem: 'Your operating system already reduces motion. Branchloom follows it.',
    graphics: 'Use hardware acceleration',
    graphicsHint: 'Turn it off if the picture flickers or parts of the app stay blank.',
    restart: 'Applies the next time Branchloom starts. Running work is not interrupted.',
    failed: 'The setting could not be saved. The previous one still applies.',
  },
  fr: {
    title: 'Performances',
    motion: 'Réduire les animations',
    motionHint: 'Les vues, les cartes et les fenêtres changent sans animation. Effet immédiat.',
    motionSystem: 'Votre système réduit déjà les animations. Branchloom suit ce réglage.',
    graphics: 'Utiliser l’accélération matérielle',
    graphicsHint: 'Désactivez-la si l’image scintille ou si une partie de l’application reste vide.',
    restart: 'Prend effet au prochain démarrage de Branchloom. Le travail en cours continue.',
    failed: 'Le réglage n’a pas pu être enregistré. L’ancien reste en vigueur.',
  },
  'zh-CN': {
    title: '性能',
    motion: '减少动态效果',
    motionHint: '视图、卡片和窗口切换时不显示动画，立即生效。',
    motionSystem: '操作系统已减少动态效果，Branchloom 会遵循该设置。',
    graphics: '使用硬件加速',
    graphicsHint: '如果画面闪烁或应用的部分区域空白，请将其关闭。',
    restart: '下次启动 Branchloom 时生效，正在进行的工作不会中断。',
    failed: '无法保存此设置，仍使用之前的设置。',
  },
  ru: {
    title: 'Производительность',
    motion: 'Уменьшить движение',
    motionHint: 'Экраны, карточки и окна меняются без анимации. Действует сразу.',
    motionSystem: 'Система уже уменьшает движение. Branchloom следует этой настройке.',
    graphics: 'Использовать аппаратное ускорение',
    graphicsHint: 'Выключите его, если изображение мерцает или часть приложения остаётся пустой.',
    restart: 'Вступит в силу при следующем запуске Branchloom. Текущая работа не прервётся.',
    failed: 'Не удалось сохранить настройку. Действует прежняя.',
  },
};
