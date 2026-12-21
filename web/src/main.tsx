import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@xyflow/react/dist/style.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/app.css';
import './styles/ui.css';
import { App } from './App';
import { ApiRequestError } from './lib/api';

/** an answer such as "not found" will not change by asking again */
const isFinal = (e: Error) => e instanceof ApiRequestError && e.status >= 400 && e.status < 500;

const queryClient = new QueryClient({
  defaultOptions: {
    // "always": the server is on this computer, so a missing internet connection must not stop anything
    queries: { networkMode: 'always', retry: (failures, e) => failures < 1 && !isFinal(e), refetchOnWindowFocus: false, staleTime: 15_000 },
    mutations: { networkMode: 'always' },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
