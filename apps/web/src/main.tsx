import './theme.css';
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { AuthScreen, ResetScreen } from './Auth.tsx';
import { loadUser, user, where } from './api.ts';
import { ComputerScreen } from './Computer.tsx';
import { ComputersScreen } from './Computers.tsx';
import { close, closeAll } from './connect.ts';
import { DeviceScreen } from './Device.tsx';
import { GridScreen } from './Grid.tsx';

// The theme is the one that the user picked in the settings of the desk, else the one of the system.
const dark = window.matchMedia('(prefers-color-scheme: dark)');
const theme = () => {
  let picked = 'system';
  try {
    picked = JSON.parse(localStorage.getItem('prefs') ?? '{}').theme ?? 'system';
  } catch {}
  const on = picked === 'dark' || (picked === 'system' && dark.matches);
  document.documentElement.setAttribute('data-theme', on ? 'dark' : 'light');
};
theme();
dark.addEventListener('change', theme);
window.addEventListener('storage', theme);

// Inside the desktop app, the window already has the logo.
if (/ AgenticPane\//.test(navigator.userAgent)) document.documentElement.dataset.inApp = '';

function App() {
  const u = user.use();
  const at = where.use();
  const path = at.split('?')[0]!;
  const agent = /^\/c\/([^/]+)\/a\/([^/]+)$/.exec(path);
  const computer = /^\/c\/([^/]+)$/.exec(path);
  // The same screen for both. An address with an agent shows that agent in its pane.
  const place = agent ?? computer;
  // `/list` was a page of its own, and can still be on a home screen.
  const fleet = /^\/(?:list|m\/([^/]+)(?:\/a\/([^/]+))?)?$/.exec(path);
  // The desk holds one line, and the grid of the web app holds all. Every other page holds none.
  const lines = !u ? 'none' : place ? 'desk' : fleet ? 'fleet' : 'none';
  useEffect(() => {
    if (lines === 'none') closeAll();
    else if (lines === 'fleet') close();
  }, [lines]);
  if (path === '/reset-password') return <ResetScreen />;
  if (u === undefined) return null;
  if (!u) {
    const why =
      at === '/?deleted'
        ? 'Your account is deleted.'
        : path === '/device'
          ? 'Sign in to let your computer use your account.'
          : undefined;
    return <AuthScreen why={why} />;
  }
  if (path === '/device') return <DeviceScreen />;
  if (place) {
    const id = decodeURIComponent(place[1]!);
    return <ComputerScreen key={id} id={id} agentId={agent ? decodeURIComponent(agent[2]!) : undefined} />;
  }
  if (path === '/computers') return <ComputersScreen />;
  const part = (i: number) => (fleet?.[i] ? decodeURIComponent(fleet[i]) : null);
  return <GridScreen machine={part(1)} agent={part(2)} />;
}

void loadUser();
createRoot(document.getElementById('root')!).render(<App />);
