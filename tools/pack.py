# Packs the download from dist/public, the checked copy that tools/public.mjs makes. Run that first.
import json, os, zipfile

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = os.path.join(root, 'dist', 'public')
ver = json.load(open(os.path.join(src, 'package.json'), encoding='utf-8'))['version']
out = os.path.join(root, 'dist', 'playmcp-studio-%s.zip' % ver)

n = 0
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for base, dirs, files in os.walk(src):
        dirs[:] = [d for d in dirs if d not in ('.git', 'node_modules', 'cache', 'dist', 'site')]
        for f in files:
            full = os.path.join(base, f)
            z.write(full, 'playmcp-studio/' + os.path.relpath(full, src).replace(os.sep, '/'))
            n += 1
print('%s  (%d files, %.1f MB)' % (out, n, os.path.getsize(out) / 1e6))
