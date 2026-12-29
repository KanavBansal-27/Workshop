import './lib/beat';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import Crash from './components/Crash';
import './styles.css';
import './glass.css';
import { realGlass } from '../runtime/glass.js';

realGlass('.glass:not(.glass-sm)');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Crash>
      <App />
    </Crash>
  </React.StrictMode>,
);
