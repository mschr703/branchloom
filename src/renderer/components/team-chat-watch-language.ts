import { phraseBook } from '../phrase-book';

/** The regular look of the manager at a shared board. */
export const chatWatchText = phraseBook({
  'Von selbst nachschauen': ['Look by itself', 'Vérifier de lui-même', '自动查看', 'Проверять самостоятельно'],
  'Nachschauen: aus': ['Look: off', 'Vérification : non', '查看：关闭', 'Проверка: выкл.'],
  'Nachschauen: {0}': ['Look: {0}', 'Vérification : {0}', '查看：{0}', 'Проверка: {0}'],
  'jede Stunde': ['every hour', 'toutes les heures', '每小时', 'каждый час'],
  'alle {0} Stunden': ['every {0} hours', 'toutes les {0} heures', '每 {0} 小时', 'раз в {0} {0|час|часа|часов}'],
  'einmal am Tag': ['once a day', 'une fois par jour', '每天一次', 'раз в день'],
  'Meldet hier, was fertig oder gescheitert ist und was auf euch wartet.': ['Reports here what has finished or failed and what waits for you.', 'Signale ici ce qui est terminé ou a échoué et ce qui vous attend.', '在此报告哪些已完成或失败，以及哪些在等你们处理。', 'Сообщает здесь, что готово или не удалось и что ждёт вас.'],
  'nächstes Mal {0}': ['next time {0}', 'prochaine fois : {0}', '下次：{0}', 'следующий раз: {0}'],
  'Der Manager schaut jetzt nach. Gibt es etwas Neues, steht es gleich hier. Danach schaut er {0}, solange Branchloom auf diesem Gerät offen ist.': [
    'The manager is looking now. If there is news, it appears here in a moment. After that it looks {0} while Branchloom is open on this device.',
    'Le gestionnaire vérifie maintenant. S’il y a du nouveau, cela s’affiche ici dans un instant. Ensuite, il vérifie {0} tant que Branchloom est ouvert sur cet appareil.',
    '管理器正在查看。如有新情况，会马上显示在这里。之后只要此设备上的 Branchloom 处于打开状态，它会{0}查看一次。',
    'Менеджер сейчас проверяет. Если есть новости, они скоро появятся здесь. Затем он проверяет {0}, пока Branchloom открыт на этом устройстве.'],
  'Alle 3 Stunden nachschauen und hier melden, was fertig oder gescheitert ist und was auf euch wartet.': [
    'Look every 3 hours and report here what has finished or failed and what waits for you.',
    'Vérifier toutes les 3 heures et signaler ici ce qui est terminé ou a échoué et ce qui vous attend.',
    '每 3 小时查看一次，并在此报告哪些已完成或失败，以及哪些在等你们处理。',
    'Проверять раз в 3 часа и сообщать здесь, что готово или не удалось и что ждёт вас.'],
});
