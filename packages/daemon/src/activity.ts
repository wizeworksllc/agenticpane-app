import path from 'node:path';
import type { HookEvent } from '@agenticpane/adapters';

const short = (t: string, n = 70) => {
  const line = t.trim().split(/\r?\n/)[0] ?? '';
  return line.length > n ? `${line.slice(0, n - 1)}…` : line;
};
const fileName = (p: unknown) => (typeof p === 'string' && p ? path.basename(p) : 'a file');

/**
 * What an agent does now, in a few words, for the status bar. Undefined means "no news".
 * Only names and commands: we never keep what the agent writes or reads.
 */
export function activityOf(e: HookEvent): string | null | undefined {
  const i = e.tool_input ?? {};
  switch (e.hook_event_name) {
    case 'UserPromptSubmit':
    case 'PostToolUse':
    case 'PostToolUseFailure':
      return 'Thinks';
    case 'Stop':
      return null;
    case 'PreToolUse':
      break;
    default:
      return undefined;
  }
  const tool = e.tool_name ?? '';
  if (/^(Bash|PowerShell|shell|bash|powershell)$/.test(tool) && typeof i.command === 'string')
    return `Runs ${short(i.command)}`;
  if (/^(Edit|MultiEdit|NotebookEdit|edit|str_replace_editor|apply_patch)$/.test(tool))
    return `Edits ${fileName(i.file_path ?? i.notebook_path ?? i.path)}`;
  if (/^(Write|create)$/.test(tool)) return `Writes ${fileName(i.file_path ?? i.path)}`;
  if (/^(Read|view)$/.test(tool)) return `Reads ${fileName(i.file_path ?? i.path)}`;
  if (/^(Grep|Glob|grep|glob)$/.test(tool))
    return typeof i.pattern === 'string' ? `Searches for ${short(i.pattern, 40)}` : 'Searches';
  if (tool === 'WebSearch') return 'Searches the web';
  if (tool === 'WebFetch' && typeof i.url === 'string') {
    try {
      return `Reads ${new URL(i.url).host}`;
    } catch {
      return 'Reads a web page';
    }
  }
  if (/^(Task|Agent)$/.test(tool)) return 'Starts a helper agent';
  if (tool === 'TodoWrite') return 'Updates its to-do list';
  const mcp = /^mcp__(.+?)__/.exec(tool);
  if (mcp) return `Uses ${mcp[1]!.replace(/^claude_ai_/, '').replace(/_/g, ' ')}`;
  return tool ? `Uses ${tool}` : undefined;
}
