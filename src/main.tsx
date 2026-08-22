import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { simClient } from './state/simClient';
import { useApp } from './state/store';
import { runTool, TOOLS } from './core/ai/tools';
import { recorder } from './core/data/session';

// Dev-only console handle: drive the sandbox without the UI while debugging.
if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__bio = { simClient, useApp, runTool, TOOLS, recorder };
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
