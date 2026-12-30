"""Stage a fresh comparison in artifacts/. Windows x64, Node and Chrome."""
from pathlib import Path
from datetime import datetime
import argparse
import shutil
import subprocess
import sys

source = Path(__file__).resolve().parent
root = source.parents[1]
cli = argparse.ArgumentParser()
cli.add_argument('--jobs', type=int, default=6)
cli.add_argument('--prepare-only', action='store_true')
cli.add_argument('--no-browser', action='store_true')
options = cli.parse_args()
if not 1 <= options.jobs <= 32:
    cli.error('Choose between 1 and 32 worker threads.')
run = root / 'artifacts' / datetime.now().strftime('matches-%Y%m%d-%H%M%S')
run.mkdir(parents=True)
print(run, flush=True)
for file in source.iterdir():
    if file.suffix in {'.mjs','.py','.ps1','.json'} and file.name != 'run.py':
        shutil.copyfile(file, run / file.name)

def execute(*cmd):
    subprocess.run(cmd, cwd=run, check=True)

def python(script, *args):
    execute(sys.executable, '-X', 'utf8', script, *args)

python('prepare.py')
python('prepare_lin.py')
python('build.py')
if options.prepare_only:
    sys.exit()
# Timing is measured separately in a browser. These workers only score decisions.
for version in ['before', 'after']:
    execute('node','bench.mjs',version,'64',str(options.jobs))
    execute('node','bench.mjs',version,'256',str(options.jobs),'486','two')
python('score.py')
python('score.py','256')
if not options.no_browser:
    execute('powershell.exe','-NoProfile','-File','compile.ps1')
    python('browser.py','12','6')
    python('score.py','time')
