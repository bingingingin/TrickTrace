import os,sys,threading,http.server,subprocess
from pathlib import Path
from functools import partial
os.chdir(Path(__file__).resolve().parent)
class Local(http.server.SimpleHTTPRequestHandler):
 extensions_map={'.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm'}
 def end_headers(self):
  self.send_header('Cross-Origin-Opener-Policy','same-origin')
  self.send_header('Cross-Origin-Embedder-Policy','require-corp')
  super().end_headers()
 def log_message(self,*args): pass
servers=[]
for k in ['before','after']:
 s=http.server.ThreadingHTTPServer(('127.0.0.1',0),partial(Local,directory=k+'/dist'))
 servers.append(s);threading.Thread(target=s.serve_forever,daemon=True).start()
try:
 subprocess.run(['node','browser.mjs',*[str(s.server_port) for s in servers],*sys.argv[1:]],check=True)
finally:
 for s in servers:s.shutdown()