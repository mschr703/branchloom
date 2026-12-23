import { type LanguagePreference } from '../language';

interface LeftoverCopy {
  title: string; own: string; ownHint: string; maybe: string; maybeHint: string; since: string;
  end: string; confirm: string; confirmHint: string; cancel: string; failed: string;
}

const copy: Record<LanguagePreference, LeftoverCopy> = {
  de: {
    title: 'Übrig nach dem Lauf', own: 'Agentenprozess läuft noch', ownHint: 'Branchloom steuert ihn nicht mehr. Die Karte startet erst wieder, wenn er beendet ist.',
    maybe: 'Gehört möglicherweise zu diesem Lauf', maybeHint: 'Das kann ein Server oder Befehl sein, den du noch brauchst. Branchloom beendet ihn nicht.', since: 'seit',
    end: 'Beenden', confirm: 'Jetzt beenden', confirmHint: 'Der Agent bricht sofort ab. Prüfe danach seine Dateien.', cancel: 'Abbrechen',
    failed: 'Der Prozess wurde nicht beendet.',
  },
  en: {
    title: 'Left over after the run', own: 'The agent process is still running', ownHint: 'Branchloom no longer controls it. The card can start again once it has ended.',
    maybe: 'Possibly belongs to this run', maybeHint: 'This may be a server or command that you still need. Branchloom does not end it.', since: 'since',
    end: 'End', confirm: 'End now', confirmHint: 'The agent stops at once. Check its files afterwards.', cancel: 'Cancel',
    failed: 'The process was not ended.',
  },
  fr: {
    title: 'Restes après l’exécution', own: 'Le processus de l’agent est encore actif', ownHint: 'Branchloom ne le contrôle plus. La carte ne redémarre qu’une fois ce processus terminé.',
    maybe: 'Appartient peut-être à cette exécution', maybeHint: 'Il peut s’agir d’un serveur ou d’une commande dont vous avez encore besoin. Branchloom ne l’arrête pas.', since: 'depuis',
    end: 'Arrêter', confirm: 'Arrêter maintenant', confirmHint: 'L’agent s’interrompt aussitôt. Vérifiez ensuite ses fichiers.', cancel: 'Annuler',
    failed: 'Le processus n’a pas été arrêté.',
  },
  'zh-CN': {
    title: '运行后遗留', own: '智能体进程仍在运行', ownHint: 'Branchloom 已不再控制它。结束后，该卡片才能再次启动。',
    maybe: '可能属于这次运行', maybeHint: '这可能是你仍需要的服务器或命令。Branchloom 不会结束它。', since: '开始于',
    end: '结束', confirm: '立即结束', confirmHint: '智能体会立刻中断。之后请检查它的文件。', cancel: '取消',
    failed: '进程未结束。',
  },
  ru: {
    title: 'Осталось после запуска', own: 'Процесс агента ещё работает', ownHint: 'Branchloom им больше не управляет. Карточку можно запустить снова после его завершения.',
    maybe: 'Возможно, относится к этому запуску', maybeHint: 'Это может быть сервер или команда, которые вам ещё нужны. Branchloom их не завершает.', since: 'с',
    end: 'Завершить', confirm: 'Завершить сейчас', confirmHint: 'Агент прервётся сразу. Затем проверьте его файлы.', cancel: 'Отмена',
    failed: 'Процесс не завершён.',
  },
};

export const leftoverCopy = (language: LanguagePreference): LeftoverCopy => copy[language];
