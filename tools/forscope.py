#!/usr/bin/env python3
"""Hoist pre-standard for-loop variables: `for( int i = 0; ...)` whose `i` is
used after the loop becomes `int i; for( i = 0; ...)` (the old MSVC/Watcom
scope rule). Driven by compiler errors; loops until a file stops changing."""
import re, subprocess, sys, os
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = root  # the game sources are at the repo root
flags = ['-include', f'{src}/port/compat.h', f'-I{src}/port/include', f'-I{src}', f'-I{src}/port',
         '-DW_95', '-std=gnu++98', '-fno-exceptions', '-Wno-everything', '-sUSE_SDL=2',
         '-fsyntax-only', '-ferror-limit=0', '-x', 'c++']
def errors(path):
    r = subprocess.run(['em++', *flags, path], capture_output=True, text=True, errors='replace')
    return r.stderr
def fix(path):
    for _ in range(60):
        err = errors(path)
        base = os.path.basename(path)
        und = [(int(m.group(1)), m.group(2)) for m in re.finditer(
            re.escape(base) + r":(\d+):\d+: error: use of undeclared identifier '(\w+)'", err)]
        redef = [(int(m.group(1)), m.group(2)) for m in re.finditer(
            re.escape(base) + r":(\d+):\d+: error: redefinition of '(\w+)'", err)]
        if not und and not redef:
            return err
        lines = open(path, encoding='latin-1').read().split('\n')
        changed = False
        for ln, name in redef:
            i = ln - 1
            new = re.sub(r'for\s*\(\s*(?:unsigned\s+|long\s+|short\s+)*(?:int|long|char|short|double|unsigned)\s+' + name + r'\b',
                         'for( ' + name, lines[i], count=1)
            if new != lines[i]:
                lines[i] = new; changed = True
        done = set()
        for ln, name in und:
            if (name) in done: continue
            pat = re.compile(r'for\s*\(\s*((?:unsigned\s+|long\s+|short\s+)*(?:int|long|char|short|double|unsigned))\s+' + name + r'\b')
            for i in range(ln - 2, max(-1, ln - 400), -1):
                m = pat.search(lines[i])
                if m:
                    typ = m.group(1)
                    lines[i] = lines[i][:m.start()] + f'{typ} {name}; ' + 'for( ' + name + lines[i][m.end():]
                    changed = True; done.add(name)
                    break
        if not changed:
            return err
        open(path, 'w', encoding='latin-1').write('\n'.join(lines))
    return errors(path)
for p in sys.argv[1:]:
    e = fix(p)
    n = e.count('error:')
    print(f'{n:3d} {os.path.basename(p)}')
