import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../src/App';
import './mobile.css';
import { initializeMobileStorage } from './deviceInit';
import { RequiredFieldIndicators } from '../src/components/RequiredFieldIndicators';

initializeMobileStorage()
  .then(() => createRoot(document.getElementById('root')!).render(
    <StrictMode><RequiredFieldIndicators /><App /></StrictMode>,
  ))
  .catch(() => {
    const root = document.getElementById('root');
    if (root) root.textContent = 'Không thể khởi tạo lưu trữ bảo mật. Vui lòng mở lại ứng dụng.';
  });
