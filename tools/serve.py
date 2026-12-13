#!/usr/bin/env python3
"""Local dev server for Tube Time Machine: a plain static server that tells the browser to revalidate every file.

python3 -m http.server sends no Cache-Control, so browsers reuse cached JS modules heuristically. While files are
being edited that can mix old and new modules in one page (e.g. a freshly loaded depth3d.js importing a name the
cached slice.js doesn't export yet), which breaks lazily loaded views. `no-cache` keeps every load consistent.

Usage: python3 tools/serve.py [port]   (from the project root; default port 8765, bound to 127.0.0.1)
"""
import functools, http.server, os, sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

class NoCache(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.mjs': 'text/javascript',
                      '.webp': 'image/webp', '.svg': 'image/svg+xml', '.json': 'application/json'}
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()
    def log_message(self, *a): pass

if __name__ == '__main__':
    handler = functools.partial(NoCache, directory=ROOT)
    with http.server.ThreadingHTTPServer(('127.0.0.1', PORT), handler) as httpd:
        print(f'Serving {ROOT} at http://127.0.0.1:{PORT}/ (no-cache)', flush=True)
        httpd.serve_forever()
