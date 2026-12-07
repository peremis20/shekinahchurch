#!/usr/bin/env python3
"""Mobile speed (Dec 6, 2026): every built page carried the full text of every article in its POSTS list (about 1 MB).
This keeps all post metadata but drops 'body' from every post, except the post a /blog/<slug>/ page shows.
Links to a post without a body make a normal page load (see nav() in index.src.html), so nothing breaks.
Run after anything that writes full POSTS lists into pages (build.py calls it at the end; add_posts.py and
_drafts/seo-upgrades/apply.py call it after their sync). content-defaults.json, the admin and the API keep full text."""
import json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def slim_text(s, keep_slug=None):
    if 'let POSTS = [\n' not in s: return s
    a = s.index('let POSTS = [\n') + len('let POSTS = [\n'); e = s.index('\n];', a) + 1
    out = []
    for line in s[a:e].splitlines():
        t = line.strip().rstrip(',')
        if not t: continue
        p = json.loads(t)
        slug = p.get('slug') or p.get('id')
        if slug != keep_slug: p.pop('body', None)
        out.append('  ' + json.dumps(p, ensure_ascii=False) + ',\n')
    return s[:a] + ''.join(out) + s[e:]
def run(root=ROOT):
    n = 0
    for dp, dn, fn in os.walk(root):
        rel = os.path.relpath(dp, root)
        dn[:] = [d for d in dn if not d.startswith(('.', '_')) and d not in ('node_modules', 'assets', 'admin')]
        for f in fn:
            if not f.endswith('.html'): continue
            path = os.path.join(dp, f); r = os.path.relpath(path, root).replace(os.sep, '/')
            s = open(path, encoding='utf-8').read()
            m = re.match(r'blog/([^/]+)/index\.html$', r)
            t = slim_text(s, m.group(1) if m else None)
            if t != s: open(path, 'w', encoding='utf-8').write(t); n += 1
    print('slim_posts: slimmed', n, 'pages')
if __name__ == '__main__':
    run(sys.argv[1] if len(sys.argv) > 1 else ROOT)
