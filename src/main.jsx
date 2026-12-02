import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles/theme.css';
import './styles/app.css';
import './styles/timeline.css';
import './styles/chain.css';
import './styles/bars.css';
import './styles/recording.css';
import './styles/export.css';
import './styles/studio.css';
import './styles/assistant.css';
import './styles/lab.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
