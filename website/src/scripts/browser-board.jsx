import { createRoot } from 'react-dom/client';
import { BoardView } from '../../../src/renderer/components/BoardView';
import { bindSample, sampleStudio } from './sample-studio.js';

export function mountBoard(element, options) {
  const root = createRoot(element);
  const language = ({ de: 'de', fr: 'fr', ru: 'ru', zh: 'zh-CN' })[document.documentElement.lang.split('-')[0]] || 'en';
  const refresh = () => root.render(
    <BoardView snapshot={sampleStudio.snapshot()} language={language} mutate={async action => action()} />
  );
  bindSample({ ...options, onChange(item) {
    refresh();
    options.onChange(item);
  } });
  refresh();
  return () => root.unmount();
}
