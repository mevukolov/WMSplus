"""Stable entry point used by both Windows tasks."""
from pathlib import Path
import json, os, re, subprocess, sys
BASE = Path(__file__).resolve().parent
APP = BASE/'application.py'
BACKUP = BASE/'previous.py'
CANDIDATE = BASE/'candidate.py'

def check_build(path, version):
    subprocess.run([sys.executable,'-X','utf8','-B',str(path),'--check',version],
                   timeout=15,check=True)

def install_release(bundle,current):
    node=BASE/'runtime/playwright/driver/node.exe'
    output=subprocess.run([str(node),str(BASE/'verify.cjs')],input=json.dumps(bundle).encode(),
                          stdout=subprocess.PIPE,timeout=8,check=True)
    release=json.loads(output.stdout)
    version=release['version']
    if not re.fullmatch(r'\d+\.\d+',version):
        raise ValueError('version')
    parts=lambda v:tuple(map(int,v.split('.')))
    if parts(version)<=parts(current):
        raise ValueError('obsolete')
    CANDIDATE.write_bytes(release['source'].encode('utf-8'))
    try:
        check_build(CANDIDATE,version)
        temp=BASE/'previous.tmp'
        temp.write_bytes(APP.read_bytes())
        temp.replace(BACKUP)
        CANDIDATE.replace(APP)
        try:
            check_build(APP,version)
        except Exception:
            BACKUP.replace(APP)
            raise
    finally:
        CANDIDATE.unlink(missing_ok=True)

if __name__=='__main__':
    exec(compile(APP.read_bytes(),str(APP),'exec'))
