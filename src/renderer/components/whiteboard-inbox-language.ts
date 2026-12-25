import { useMemo } from 'react';
import { fill } from '../shortcut-language';
import { useUiLanguage } from '../ui-language';

const strings = {
  de: { title: 'Neu vom Board', hint: 'Zieh eine Karte auf die Fläche, in einen Bereich oder auf ein inneres Whiteboard.',
    search: 'Karten suchen', searchFor: 'Titel oder Spalte', none: 'Keine Karte gefunden.',
    place: '{name} auf die Fläche legen', placeTip: 'Auf die Fläche legen', hide: '{name} ausblenden', hideTip: 'Ausblenden', open: '{name} öffnen',
    hideAll: '{n} Treffer ausblenden', more: '{n} weitere zeigen', hidden: 'Ausgeblendet', hiddenAbout: 'Auf dem Kanban bleiben diese Karten sichtbar.', show: 'Wieder zeigen', showNamed: '{name} wieder zeigen',
    empty: 'Gerade wartet keine Karte.', emptyAbout: 'Neue Karten vom Kanban erscheinen hier von selbst.', close: 'Ablage schließen', byColumn: 'Alle nach Spalten ablegen',
    placed: '„{name}“ liegt jetzt auf der Fläche.', placedIn: '„{name}“ liegt jetzt in „{place}“.', changed: 'Die Karte oder das Whiteboard hat sich inzwischen geändert. Du siehst jetzt den neuen Stand.',
    team: { hint: 'Zieh eine Karte auf die Fläche, in eine Spalte oder auf ein inneres Whiteboard.', hideAll: '{n} Treffer für alle ausblenden',
      hiddenAbout: 'Für alle im Projekt ausgeblendet. Auf dem Kanban bleiben diese Karten sichtbar.', hide: '{name} für alle ausblenden', hideTip: 'Für alle ausblenden' } },
  en: { title: 'New from the board', hint: 'Drag a card onto the canvas, into an area or onto an inner whiteboard.',
    search: 'Search cards', searchFor: 'Title or column', none: 'No card found.',
    place: 'Place {name} on the canvas', placeTip: 'Place on the canvas', hide: 'Hide {name}', hideTip: 'Hide', open: 'Open {name}',
    hideAll: 'Hide {n} matches', more: 'Show {n} more', hidden: 'Hidden', hiddenAbout: 'These cards stay visible on the Kanban board.', show: 'Show again', showNamed: 'Show {name} again',
    empty: 'No card is waiting.', emptyAbout: 'New cards from the Kanban board appear here by themselves.', close: 'Close the tray', byColumn: 'Place all by column',
    placed: '“{name}” is now on the canvas.', placedIn: '“{name}” is now in “{place}”.', changed: 'The card or the whiteboard has changed in the meantime. You now see the current state.',
    team: { hint: 'Drag a card onto the canvas, into a column or onto an inner whiteboard.', hideAll: 'Hide {n} matches for everyone',
      hiddenAbout: 'Hidden for everyone in the project. These cards stay visible on the Kanban board.', hide: 'Hide {name} for everyone', hideTip: 'Hide for everyone' } },
  fr: { title: 'Nouveau sur le Kanban', hint: 'Faites glisser une carte sur la surface, dans une zone ou sur un tableau blanc intérieur.',
    search: 'Rechercher des cartes', searchFor: 'Titre ou colonne', none: 'Aucune carte trouvée.',
    place: 'Placer {name} sur la surface', placeTip: 'Placer sur la surface', hide: 'Masquer {name}', hideTip: 'Masquer', open: 'Ouvrir {name}',
    hideAll: 'Masquer {n} résultats', more: 'Afficher {n} de plus', hidden: 'Masquées', hiddenAbout: 'Ces cartes restent visibles sur le Kanban.', show: 'Afficher de nouveau', showNamed: 'Afficher de nouveau {name}',
    empty: 'Aucune carte en attente.', emptyAbout: 'Les nouvelles cartes du Kanban apparaissent ici d’elles-mêmes.', close: 'Fermer le volet', byColumn: 'Tout placer par colonne',
    placed: '« {name} » est maintenant sur la surface.', placedIn: '« {name} » est maintenant dans « {place} ».', changed: 'La carte ou le tableau blanc a changé entre-temps. Vous voyez maintenant l’état actuel.',
    team: { hint: 'Faites glisser une carte sur la surface, dans une colonne ou sur un tableau blanc intérieur.', hideAll: 'Masquer {n} résultats pour tous',
      hiddenAbout: 'Masquées pour tout le projet. Ces cartes restent visibles sur le Kanban.', hide: 'Masquer {name} pour tous', hideTip: 'Masquer pour tous' } },
  'zh-CN': { title: '看板新卡片', hint: '将卡片拖到画布、区域或内部白板上。',
    search: '搜索卡片', searchFor: '标题或列', none: '未找到卡片。',
    place: '将{name}放到画布上', placeTip: '放到画布上', hide: '隐藏{name}', hideTip: '隐藏', open: '打开{name}',
    hideAll: '隐藏 {n} 个结果', more: '再显示 {n} 张', hidden: '已隐藏', hiddenAbout: '这些卡片在看板上仍然可见。', show: '重新显示', showNamed: '重新显示{name}',
    empty: '目前没有等待放置的卡片。', emptyAbout: '看板上的新卡片会自动出现在这里。', close: '关闭侧栏', byColumn: '全部按列放置',
    placed: '“{name}”已放到画布上。', placedIn: '“{name}”已放入“{place}”。', changed: '卡片或白板在此期间已更改。现在显示的是最新状态。',
    team: { hint: '将卡片拖到画布、列或内部白板上。', hideAll: '对所有人隐藏 {n} 个结果',
      hiddenAbout: '已对项目中所有人隐藏。这些卡片在看板上仍然可见。', hide: '对所有人隐藏{name}', hideTip: '对所有人隐藏' } },
  ru: { title: 'Новое с канбана', hint: 'Перетащите карточку на поле, в область или на внутренний холст.',
    search: 'Поиск карточек', searchFor: 'Название или столбец', none: 'Карточки не найдены.',
    place: 'Поместить на поле: {name}', placeTip: 'Поместить на поле', hide: 'Скрыть: {name}', hideTip: 'Скрыть', open: 'Открыть: {name}',
    hideAll: 'Скрыть найденные: {n}', more: 'Показать ещё {n}', hidden: 'Скрытые', hiddenAbout: 'На канбане эти карточки остаются видимыми.', show: 'Показать снова', showNamed: 'Показать снова: {name}',
    empty: 'Сейчас нет ожидающих карточек.', emptyAbout: 'Новые карточки с канбана появляются здесь сами.', close: 'Закрыть панель', byColumn: 'Разместить все по столбцам',
    placed: 'Карточка «{name}» теперь на поле.', placedIn: 'Карточка «{name}» теперь здесь: «{place}».', changed: 'Карточка или доска тем временем изменились. Теперь вы видите текущее состояние.',
    team: { hint: 'Перетащите карточку на поле, в столбец или на внутренний холст.', hideAll: 'Скрыть найденные для всех: {n}',
      hiddenAbout: 'Скрыты для всех в проекте. На канбане эти карточки остаются видимыми.', hide: 'Скрыть для всех: {name}', hideTip: 'Скрыть для всех' } },
} as const;

/** In a team, hiding a card counts for everybody and says so. */
export function useWhiteboardInboxText(team = false) {
  const language = useUiLanguage();
  return useMemo(() => {
    const { place, hide, open, hideAll, more, showNamed, placed, placedIn, ...plain } = { ...strings[language], ...(team && strings[language].team) };
    const named = (text: string) => (name: string) => fill(text, { name });
    return { ...plain, place: named(place), hide: named(hide), open: named(open), showNamed: named(showNamed),
      hideAll: (n: number) => fill(hideAll, { n: String(n) }), more: (n: number) => fill(more, { n: String(n) }),
      placed: (name: string, where?: string) => where ? fill(placedIn, { name, place: where }) : fill(placed, { name }) };
  }, [language, team]);
}
