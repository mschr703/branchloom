import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { BoardDesignPreview } from './BoardDesignPreview';
import '@fontsource-variable/ibm-plex-sans/wght.css';
import './styles.css';
import './navigation.css';
import './entry-motion.css';

const boardDesignPreview = new URLSearchParams(window.location.search).get('preview') === 'board-design';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {boardDesignPreview ? <BoardDesignPreview /> : <App />}
  </React.StrictMode>,
);
