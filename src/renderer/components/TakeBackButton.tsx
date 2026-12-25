import type { Ref } from 'react';
import { Undo2 } from 'lucide-react';
import { useTakeBackText } from './take-back-language';

/** The quiet button next to what is in the project already. */
export function TakeBackButton({ onClick, buttonRef }: { onClick: () => void; buttonRef?: Ref<HTMLButtonElement> }) {
  return <button type="button" className="text-button" ref={buttonRef} onClick={onClick}><Undo2 size={16} aria-hidden />{useTakeBackText()('Zurücknehmen')}</button>;
}
