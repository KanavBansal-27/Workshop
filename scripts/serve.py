"""Dev only: serves the pages (runtime/ and the items in data/) on 127.0.0.1:47719 without caching, so edits show on reload.
Any website can read what this serves, so everything else (.env, settings, logs) is refused."""
import http.server, os
ROOT = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
OPEN = [os.path.join(ROOT, d) for d in ('runtime', *(os.path.join('data', k) for k in ('models', 'diagrams', 'circuits', 'projects')))]
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.mjs': 'text/javascript', '.ogg': 'audio/ogg'}
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def send_head(self):
        p = os.path.normcase(os.path.realpath(self.translate_path(self.path)))
        if not any((p + os.sep).startswith(os.path.normcase(d) + os.sep) for d in OPEN):
            return self.send_error(404)
        return super().send_head()
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Access-Control-Allow-Origin', '*')
        super().end_headers()
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', 47719), H).serve_forever()
