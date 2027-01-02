"""Makes one clip from the frames of desk.mjs. Usage: python clip.py <folder of desk.mjs> <new file.mp4>"""
import json, pathlib, subprocess, sys
d = pathlib.Path(sys.argv[1]).resolve()
f = json.loads((d / 'marks.json').read_text())['frames']
lines = []
for a, b in zip(f, f[1:] + [{'at': f[-1]['at'] + 1}]):
    lines += [f"file 'frames/{a['file']}'", f"duration {max(.001, b['at'] - a['at']):.4f}"]
(d / 'list.txt').write_text('\n'.join(lines))
print('the first frame is at', f[0]['at'])
subprocess.run(['ffmpeg', '-v', 'error', '-n', '-f', 'concat', '-i', str(d / 'list.txt'), '-vf', 'fps=30,scale=2880:1620,setsar=1',
                '-c:v', 'libx264', '-crf', '14', '-preset', 'veryfast', '-g', '15', '-pix_fmt', 'yuv420p', sys.argv[2]], check=True)
