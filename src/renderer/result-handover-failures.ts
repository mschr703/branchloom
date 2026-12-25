import type { Failures } from './core-failures';

/** What handing a member's result to the owner reports in English only: German, French, Chinese, Russian. */
export const resultHandover = {
  'Nobody can pick up results in this cloud project yet. Your result stays on this device.': ['In diesem Cloud-Projekt kann noch niemand Ergebnisse abholen. Dein Ergebnis bleibt auf diesem Gerät.',
    'Dans ce projet cloud, personne ne peut encore récupérer de résultats. Votre résultat reste sur cet appareil.', '此云项目中目前还没有人能领取结果。你的结果会保留在此设备上。',
    'В этом облачном проекте пока никто не может забрать результаты. Ваш результат остаётся на этом устройстве.'],
} satisfies Failures;
