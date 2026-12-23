import { boardSizeText } from '../board-size-language';
import { panelSizes, setBoardSize, showPanelSize, useBoardSize } from '../board-size';
import type { LanguagePreference } from '../language';
import { SizeHandle } from './SizeHandle';
import './panel-size.css';

/** The left edge of an opened card. It has to be the last child of the panel, so that opening a card still focuses its content. */
export function CardWidthHandle({ language }: { language: LanguagePreference }) {
  const t = boardSizeText(language);
  return <SizeHandle edge="left" label={t('cardWidth')} hint={t('columnWidthHint')} own={useBoardSize().card} usual={560} {...panelSizes.card}
    target={handle => handle.closest<HTMLElement>('.card-drawer') ?? handle.parentElement!.querySelector<HTMLElement>('.remote-team-card-detail')}
    paint={(_, value) => showPanelSize('card', value)} onChange={card => setBoardSize({ card })} />;
}

/** Directly below the terminal whose height it changes. */
export function TerminalHeightHandle({ language }: { language: LanguagePreference }) {
  const t = boardSizeText(language);
  return <SizeHandle edge="bottom" label={t('terminalHeight')} hint={t('terminalHeightHint')} own={useBoardSize().terminal} usual={420} {...panelSizes.terminal}
    target={handle => handle.parentElement!.querySelector<HTMLElement>('.session-terminal')}
    paint={(_, value) => showPanelSize('terminal', value)} onChange={terminal => setBoardSize({ terminal })} />;
}
