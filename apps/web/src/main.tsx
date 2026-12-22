import './theme.css';
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { AuthScreen, ResetScreen } from './Auth.tsx';
import { loadUser, user, where } from './api.ts';
import { ComputerScreen } from './Computer.tsx';
import { ComputersScreen } from './Computers.tsx';
import { close } from './connect.ts';
import { DeviceScreen } from './Device.tsx';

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

function App() {
  const u = user.use();
  const at = where.use();
  const path = at.split('?')[0]!;
  const agent = /^\/c\/([^/]+)\/a\/([^/]+)$/.exec(path);
  const computer = /^\/c\/([^/]+)$/.exec(path);
  // Leaving a computer closes its line.
  useEffect(() => {
    if (!/^\/c\//.test(path)) close();
  }, [path]);
  if (path === '/reset-password') return <ResetScreen />;
  if (u === undefined) return null;
  if (!u) return <AuthScreen why={path === '/device' ? 'Sign in to let your computer use your account.' : undefined} />;
  if (path === '/device') return <DeviceScreen />;
  // The same screen for both. An address with an agent shows that agent in its pane.
  const place = agent ?? computer;
  if (place) {
    const id = decodeURIComponent(place[1]!);
    return <ComputerScreen key={id} id={id} agentId={agent ? decodeURIComponent(agent[2]!) : undefined} />;
  }
  return <ComputersScreen />;
}

void loadUser();
createRoot(document.getElementById('root')!).render(<App />);
