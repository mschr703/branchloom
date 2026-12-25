import type { Failures } from './core-failures';

/** What taking an adopted result out of the project reports in English only: German, French, Chinese, Russian. */
export const takeBackFailures = {
  'The project or the card changed since it was shown.': ['Seit der Anzeige hat sich etwas geändert. Sieh es dir noch einmal an.', 'Quelque chose a changé depuis l’affichage. Regardez à nouveau.', '显示后有了更改。请重新查看。', 'С момента показа что-то изменилось. Посмотрите ещё раз.'],
  'This cannot be taken back right now. Nothing was changed.': ['Das lässt sich gerade nicht zurücknehmen. Geändert wurde nichts.', 'Cela ne peut pas être annulé pour le moment. Rien n’a été modifié.', '目前无法撤回。没有更改任何内容。', 'Сейчас это нельзя отменить. Ничего не изменено.'],
  'The test of the project has to pass without this change first.': ['Zuerst muss der Test des Projekts ohne diese Änderung bestehen.', 'Le test du projet doit d’abord réussir sans cette modification.', '项目测试必须先在没有此更改的情况下通过。', 'Сначала тест проекта должен пройти без этого изменения.'],
  'The test was stopped.': ['Der Test wurde gestoppt.', 'Le test a été arrêté.', '测试已停止。', 'Тест остановлен.'],
} satisfies Failures;
