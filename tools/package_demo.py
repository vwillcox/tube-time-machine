#!/usr/bin/env python3
"""Pack the passworded demo into one file to copy to a server: dist/tube-time-machine-demo.tar.gz.

    python3 tools/package_demo.py

It holds the app as the browser loads it, and deploy/ (Docker and the sign-in service). Nothing else: no tools,
original scans, videos, tests or .env file. See deploy/README.md for what to do with it.
"""
import os, sys, tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'dist' / 'tube-time-machine-demo.tar.gz'
TOP = 'tube-demo'

# keep in step with deploy/web.Dockerfile
APP = ['index.html', 'sw.js', 'ATTRIBUTION.md', 'css', 'js', 'data', 'img', 'models', 'maps/*.jpg', 'maps/overlay', 'maps/thumbs']
DEPLOY = ['deploy/README.md', 'deploy/.env.example', 'deploy/mac-cloudflare.env', 'deploy/compose.yaml', 'deploy/Caddyfile', 'deploy/web.Dockerfile',
          'deploy/web.Dockerfile.dockerignore', 'deploy/auth/Dockerfile', 'deploy/auth/.dockerignore', 'deploy/auth/store.py',
          'deploy/auth/server.py', 'deploy/auth/manage.py', 'deploy/auth/login.html', 'deploy/auth/stats.py', 'deploy/auth/stats.html']


def files():
    for entry in APP + DEPLOY:
        matches = sorted(ROOT.glob(entry))
        if not matches:
            sys.exit(f'package_demo: {entry} is missing')
        for path in matches:
            for f in [path] if path.is_file() else sorted(path.rglob('*')):
                hidden = any(part.startswith('.') for part in f.relative_to(path).parts)
                if f.is_file() and not hidden and '__pycache__' not in f.parts:
                    yield f


def clean(info):
    """Leave out who owned the files here."""
    info.uid = info.gid = 0
    info.uname = info.gname = ''
    info.mode = 0o755 if info.name.endswith('manage.py') else 0o644
    return info


def main():
    OUT.parent.mkdir(exist_ok=True)
    tmp = OUT.with_suffix('.tmp')
    n = 0
    with tarfile.open(tmp, 'w:gz') as tar:
        for f in files():
            tar.add(f, f'{TOP}/{f.relative_to(ROOT).as_posix()}', recursive=False, filter=clean)
            n += 1
    os.replace(tmp, OUT)
    print(f'{OUT.relative_to(ROOT)}: {n} files, {OUT.stat().st_size / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
