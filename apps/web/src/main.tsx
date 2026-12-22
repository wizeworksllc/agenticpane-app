import './theme.css';
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { AgentScreen } from './AgentView.tsx';
import { AuthScreen, ResetScreen } from './Auth.tsx';
import { loadUser, user, where } from './api.ts';
import { ComputerScreen } from './Computer.tsx';
import { ComputersScreen } from './Computers.tsx';
import { close } from './connect.ts';
import { DeviceScreen } from './Device.tsx';

// The theme follows the system.
const dark = window.matchMedia('(prefers-color-scheme: dark)');
const theme = () => document.documentElement.setAttribute('data-theme', dark.matches ? 'dark' : 'light');
theme();
dark.addEventListener('change', theme);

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
  if (agent) return <AgentScreen computerId={decodeURIComponent(agent[1]!)} agentId={decodeURIComponent(agent[2]!)} />;
  if (computer) return <ComputerScreen id={decodeURIComponent(computer[1]!)} />;
  return <ComputersScreen />;
}

void loadUser();
createRoot(document.getElementById('root')!).render(<App />);
