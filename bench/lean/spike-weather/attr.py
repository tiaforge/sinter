# attr.py <cN.js>: leave-one-out size attribution. For each group of top-level declarations, replace their bodies
# with stubs (names kept so the file still bundles), minify like the build, and print how many gzip bytes go away.
import re, subprocess, sys, os
src = open(sys.argv[1]).read()
def size(code):
    open('/tmp/claude-0/s/680253571370/scratchpad/attr-tmp.js', 'w').write(code)
    out = subprocess.run(['node', 'min.mjs', '/tmp/claude-0/s/680253571370/scratchpad/attr-tmp.js'], capture_output=True, text=True).stdout
    return int(re.search(r'gzip (\d+)', out).group(1))
def stub(code, name):
    # find "function name(" or "var name =" at one tab indent; replace through the next top-level declaration
    m = re.search(r'^\t(?:async )?function ' + re.escape(name) + r'\(|^\tvar ' + re.escape(name) + r' = ', code, re.M)
    if not m: raise SystemExit('no ' + name)
    nxt = re.search(r'^\t(?:var |function |async function |if |Y = |z\(|//)', code[m.end():], re.M)
    end = m.end() + nxt.start() if nxt else len(code)
    decl = code[m.start():m.end()]
    rep = ('\tvar ' + name + ' = () => 0;\n') if True else ''
    return code[:m.start()] + rep + code[end:]
groups = {l.split(':')[0]: l.split(':')[1:] for l in sys.argv[2:]}
base = size(src)
print('total', base)
for g, names in groups.items():
    c = src
    for n in names: c = stub(c, n)
    print(f'{g:12s} {base - size(c):5d}  ({" ".join(names)})')
