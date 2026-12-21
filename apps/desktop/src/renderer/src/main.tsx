import './theme.css';
import { ToastProvider } from '@wizeworks/silicaui-react';
import { AppWindow } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ap, applyTheme } from './store.ts';

/** The small sign that follows the pointer while a tab is outside all windows. */
function Ghost() {
  const [name, setName] = useState('');
  useEffect(() => ap.on('ghost', (g) => setName(g.name)), []);
  return (
    <div className="m-1 flex h-14 items-center gap-3 rounded-box border-2 border-primary bg-base-200 px-3 text-base-content">
      <AppWindow className="size-5 shrink-0" />
      <span className="min-w-0">
        <strong className="block truncate leading-tight font-bold">{name}</strong>
        <span className="block text-sm leading-tight">Let go to open a window</span>
      </span>
    </div>
  );
}

const ghost = location.hash === '#ghost';
if (ghost) document.documentElement.classList.add('ghost-page');
applyTheme();
createRoot(document.getElementById('root')!).render(
  ghost ? (
    <Ghost />
  ) : (
    <ToastProvider>
      <App />
    </ToastProvider>
  ),
);
