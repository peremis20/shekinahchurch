#!/usr/bin/env python3
"""Apply checked site page keyword edits (prepared Dec 4, 2026).
Usage: python3 _drafts/site-keywords/apply_pages.py [--dry-run] [--pages home,visit,...]
Each edit {file, old, new, page}: old must occur exactly once in its source file, or the edit is skipped and listed.
Strings from _build/index.src.html are also replaced in every built .html (the app bundle is copied into each page)."""
import json, os, subprocess, sys
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.chdir(ROOT)
E_ = json.load(open('_drafts/site-keywords/pages-final.json', encoding='utf-8'))
only = None
for a in sys.argv:
    if a.startswith('--pages='): only = set(a.split('=', 1)[1].split(','))
built = [l for l in subprocess.check_output(['git', 'ls-files', '*.html']).decode().split() if not l.startswith('_build')]
ok, skip, touched = 0, [], set()
for e in E_:
    if only and e.get('page') not in only: continue
    f = e['file']
    s = open(f, encoding='utf-8').read()
    if s.count(e['old']) != 1:
        skip.append((e.get('page'), f, e['old'][:60])); continue
    ok += 1
    if '--dry-run' in sys.argv: continue
    open(f, 'w', encoding='utf-8').write(s.replace(e['old'], e['new'])); touched.add(f)
    if f.endswith('index.src.html'):
        for b in built:
            t = open(b, encoding='utf-8').read()
            if e['old'] in t:
                open(b, 'w', encoding='utf-8').write(t.replace(e['old'], e['new'])); touched.add(b)
print('applied', ok, 'skipped', len(skip)); [print('  SKIP', x) for x in skip]
print('files touched', len(touched))
