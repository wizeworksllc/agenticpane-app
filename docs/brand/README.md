# Brand

The rules are in [brand.md](brand.md). The logos, icons and colors are in `images/AgenticPane-Logo-Pack`. The overview picture is [brand-board.png](brand-board.png).

## How the app uses it

All looks are in one file: `apps/desktop/src/renderer/src/theme.css`. Do not write color codes in screens.

| Color | Meaning in the app |
|---|---|
| Amber | The brand, the pane you are in, and the main button |
| Orange | An agent needs you |
| Blue | Running |
| Green | Completed |
| Red | Error |
| Grey | Idle or stopped |

- Each state has a color, a sign and a word. Nobody has to know the colors.
- No amber text on a light background. Use Deep Amber there.
- The terminals have their own colors. Settings has "White terminals". The start value is dark, because most agent tools draw for a dark terminal.

## The screens

They follow the pictures in `images/mockups`. We made these choices:

- **New pane** is smaller than its picture. The workspace already knows the folder, the shell and the computer. "Terminal" has a field for a command, so any other tool can start there. The choice of computer comes in phase 3.
- **Search** is Ctrl+Shift+K on Windows and Linux. Ctrl+K belongs to the terminals.
