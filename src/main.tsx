import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import { StoreProvider } from './store';
import { ToastProvider } from './ui';
import { AgentRunnerProvider } from './ai/agent/runner';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <StoreProvider>
      <ToastProvider>
        <AgentRunnerProvider>
          <HashRouter>
            <App />
          </HashRouter>
        </AgentRunnerProvider>
      </ToastProvider>
    </StoreProvider>
  </React.StrictMode>,
);
