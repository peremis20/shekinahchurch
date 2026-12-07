#!/usr/bin/env python3
"""Apply the checked SEO and AI search upgrades (prepared Dec 4, 2026; go live Dec 16, 2026).
Usage: python3 _drafts/seo-upgrades/apply.py --next [--dry-run]   (Jimmy, Dec 4: one article a week, in order.json order)
       python3 _drafts/seo-upgrades/apply.py [--dry-run]          (all at once; not used)
For each post in after.json: if the live post in content-defaults.json still equals before.json
(nobody changed it since Dec 4), replace the allowed fields (excerpt, metaDesc, seoTitle, title, body, keywords, read).
If a post changed since Dec 4, it is SKIPPED and listed, never overwritten.
Then syncs the embedded POSTS list in _build/index.src.html and every built .html (same as _build/add_posts.py)."""
import json, os, subprocess, sys
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.chdir(ROOT)
H = os.path.join('_drafts', 'seo-upgrades')
before = {p['slug']: p for p in json.load(open(os.path.join(H, 'before.json'), encoding='utf-8'))}
after = json.load(open(os.path.join(H, 'after.json'), encoding='utf-8'))
FIELDS0 = ['excerpt', 'metaDesc', 'seoTitle', 'title', 'body', 'keywords', 'read']
if '--next' in sys.argv:
    order = json.load(open(os.path.join(H, 'order.json'), encoding='utf-8'))['order']
    byslug = {a['slug']: a for a in after}
    cur_posts = {p['slug']: p for p in json.load(open('content-defaults.json', encoding='utf-8'))['posts']}
    def is_applied(s):
        c = cur_posts.get(s, {}); a = byslug[s]
        return all(c.get(f) == a.get(f) for f in FIELDS0 if f in a)
    pending = [s for s in order if not is_applied(s)]
    if not pending:
        print('NOTHING LEFT: all', len(order), 'articles are live'); sys.exit(0)
    before0 = {p['slug']: p for p in json.load(open(os.path.join(H, 'before.json'), encoding='utf-8'))}
    changed = [s for s in pending if cur_posts.get(s) != before0[s]]
    ready = [s for s in pending if s not in changed]
    if changed: print('CHANGED BY A TEAM SINCE DEC 4, never applied (needs a fresh check):', changed)
    if not ready:
        print('NOTHING LEFT that can be applied'); sys.exit(0)
    after = [byslug[ready[0]]]
    print('next article:', ready[0], '| left after this one:', len(ready) - 1)
FIELDS = ['excerpt', 'metaDesc', 'seoTitle', 'title', 'body', 'keywords', 'read']
d = json.load(open('content-defaults.json', encoding='utf-8'))
live = {p['slug']: p for p in d['posts']}
done, skipped = [], []
for a in after:
    s = a['slug']; cur = live.get(s)
    if cur is None or cur != before[s]:
        skipped.append(s); continue
    for f in FIELDS:
        if f in a: cur[f] = a[f]
    done.append(s)
print('applied', len(done), 'skipped', len(skipped), skipped)
if '--dry-run' in sys.argv: sys.exit(0)
json.dump(d, open('content-defaults.json', 'w', encoding='utf-8'), ensure_ascii=False)
posts_js = ''.join('  ' + json.dumps(p, ensure_ascii=False) + ',\n' for p in d['posts'])
files = ['_build/index.src.html'] + [l for l in subprocess.check_output(['git', 'ls-files', '*.html']).decode().split() if not l.startswith('_build')]
n = 0
for f in files:
    t = open(f, encoding='utf-8').read()
    if 'let POSTS = [\n' not in t: continue
    a0 = t.index('let POSTS = [\n') + len('let POSTS = [\n'); e = t.index('\n];', a0) + 1
    u = t[:a0] + posts_js + t[e:]
    if u != t: open(f, 'w', encoding='utf-8').write(u); n += 1
print('synced POSTS in', n, 'files')
sys.path.insert(0, os.path.join(ROOT, '_build'))
import slim_posts  # Dec 6, 2026: pages carry only their own article text
slim_posts.run(ROOT)
