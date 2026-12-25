import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { BoardDesignPreview } from './BoardDesignPreview';
import { PageWindow } from './PageWindow';
import { installFieldHints } from './field-hints';
import { installQuestions } from './questions';
import { ViewBoundary } from './components/ViewBoundary';
import '@fontsource-variable/ibm-plex-sans/wght.css';
import './styles.css';
import './dialog-scroll.css';
import './navigation.css';
import './entry-motion.css';

const boardDesignPreview = new URLSearchParams(window.location.search).get('preview') === 'board-design';

installQuestions();
installFieldHints();

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ViewBoundary place="app">
      {boardDesignPreview ? <BoardDesignPreview /> : window.pageWindow ? <PageWindow api={window.pageWindow} /> : <App />}
    </ViewBoundary>
  </React.StrictMode>,
);
