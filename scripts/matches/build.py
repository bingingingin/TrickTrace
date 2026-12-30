from pathlib import Path
import os,subprocess,shutil,zipfile
os.chdir(Path(__file__).resolve().parent)
for key in ['before','after']:
    p=Path(key)
    if key=='before':
        subprocess.run(['git','-C','../..','archive','-o',str(Path('base.zip').resolve()),'08351cf','src','index.html','vite.config.ts','public/dds'],check=True)
        zipfile.ZipFile('base.zip').extractall(p)
    else:
        for d in ['src','public/dds']:shutil.copytree(Path('../..')/d,p/d,dirs_exist_ok=True)
        shutil.copy2('../../vite.config.ts',p)
    names=['core/cards','engine/lead-batch','engine/lead-pool','engine/dds','engine/ccba','engine/sampling','engine/lead-constraints','engine/two-hand-line','core/two-hand','engine/two-hand-deals','engine/auction-prior']
    if key=='after':names+=['engine/deal-model']
    (p/'expose.ts').write_text('\n'.join(f"export * from './src/{name}';" for name in names))
    subprocess.run(['../../node_modules/@esbuild/win32-x64/esbuild.exe',key+'/expose.ts','--bundle','--platform=node','--format=esm','--outfile='+key+'.mjs'],check=True)
