import { Component, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { currentLanguage } from '../language';
import { viewFailureText } from './view-failure-language';
import './view-boundary.css';

type Place = { view: string } | 'card' | 'chat' | 'app';
type Props = {
  place: Place;
  /** What is shown here. Something else gets a fresh start, the same thing stays marked as failed. */
  about?: string;
  /** A card that covers the board fails inside its own drawer, with a way to close it. */
  onCloseCard?: () => void;
  children: ReactNode;
};

/**
 * React removes the whole window when something throws while it draws. This keeps the failure in the part it happened in,
 * says so, and leaves the rest of the app usable. Runs and saved work live in the main process and go on.
 */
export class ViewBoundary extends Component<Props, { error: unknown; failed: boolean; tries: number }> {
  state = { error: undefined as unknown, failed: false, tries: 0 };
  static getDerivedStateFromError(error: unknown) { return { error, failed: true }; }
  componentDidUpdate(before: Props) {
    if (this.state.failed && before.about !== this.props.about) this.setState({ failed: false, error: undefined, tries: 0 });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    const { place, onCloseCard } = this.props;
    const notice = <ViewFailure place={place} error={this.state.error}
      retry={place !== 'app' && this.state.tries === 0 ? () => this.setState({ failed: false, error: undefined, tries: 1 }) : undefined} />;
    if (!onCloseCard) return notice;
    const close = viewFailureText.speak(currentLanguage())('Karte schließen');
    return <div className="drawer-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onCloseCard(); }}>
      <aside className="card-drawer view-failure-card">
        <button type="button" className="icon-button" aria-label={close} title={close} onClick={onCloseCard}><X size={18} aria-hidden /></button>
        {notice}
      </aside>
    </div>;
  }
}

function ViewFailure({ place, error, retry }: { place: Place; error: unknown; retry: (() => void) | undefined }) {
  const t = viewFailureText.speak(currentLanguage());
  const [copied, setCopied] = useState(false);
  const title = typeof place === 'object' ? t('„{0}“ lässt sich gerade nicht anzeigen', place.view)
    : place === 'card' ? t('Diese Karte lässt sich gerade nicht anzeigen')
    : place === 'chat' ? t('Das Gespräch lässt sich gerade nicht anzeigen') : t('Branchloom lässt sich gerade nicht anzeigen');
  const detail = error instanceof Error ? error.stack || String(error) : String(error);
  return <section className="view-failure" role="alert" data-place={typeof place === 'object' ? 'view' : place}>
    <h2>{title}</h2>
    <p>{t('In der Anzeige ist ein Fehler passiert. Gespeichertes und laufende Agenten sind davon nicht betroffen.')}</p>
    <div>
      {/* Trying once more helps against a passing cause. After that only a fresh window does. */}
      {retry ? <button type="button" className="primary-button" onClick={retry}>{t('Noch einmal versuchen')}</button>
        : <button type="button" className="primary-button" onClick={() => window.location.reload()}>{t('Branchloom neu laden')}</button>}
      <button type="button" className="text-button" onClick={() => { void navigator.clipboard.writeText(detail).then(() => setCopied(true), () => undefined); }}>
        {t(copied ? 'Fehler kopiert' : 'Fehler kopieren')}</button>
    </div>
  </section>;
}
