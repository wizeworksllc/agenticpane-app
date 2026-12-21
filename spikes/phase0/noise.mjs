// A busy fake agent: numbered lines in colour, plus a status line that is redrawn in place. Stops when it is told to.
let n = 0, stop = false; process.stdin.setRawMode?.(true); process.stdin.on('data', (d) => { if (d.toString().includes('q')) stop = true; });
const tick = () => { let s = '\r\x1b[2K'; for (let i = 0; i < 3; i++) s += `\x1b[3${(n % 6) + 1}mL${++n}\x1b[0m ${'word '.repeat(n % 14)}é漢\r\n`; s += `\x1b[7m working ${n} \x1b[0m`; process.stdout.write(s); if (stop) { process.stdout.write(`\r\x1b[2KEND ${n}\r\n`); setInterval(() => {}, 1e6); } else setTimeout(tick, 25); }; tick();
