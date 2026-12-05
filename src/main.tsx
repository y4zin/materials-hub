import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

const telegramWindow = window as Window & {
  Telegram?: { WebApp?: unknown };
  TelegramWebviewProxy?: unknown;
};
if (/telegram/i.test(navigator.userAgent) || telegramWindow.Telegram?.WebApp || telegramWindow.TelegramWebviewProxy) {
  document.documentElement.classList.add('telegram-inapp-browser');
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' })
    .catch(() => undefined));
}
