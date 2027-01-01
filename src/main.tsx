import {lazy, StrictMode, Suspense} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import './themes.css';
import { isAdminPagePath } from '../shared/admin';
import { RequiredFieldIndicators } from './components/RequiredFieldIndicators';

const AdminPage = lazy(() => import('./components/admin/AdminPage'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RequiredFieldIndicators />
    {isAdminPagePath(window.location.pathname)
      ? <Suspense fallback={<p role="status">RoFinance Admin…</p>}><AdminPage /></Suspense>
      : <App />}
  </StrictMode>,
);
