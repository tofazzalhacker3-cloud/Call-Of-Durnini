#!/usr/bin/env python3
# language: Python, file: build.py — assembles the userscript and the Android asset from one source
import base64, pathlib, shutil

HERE = pathlib.Path(__file__).parent
core = (HERE / 'durniti-core.js').read_text()
head = (HERE / '_header.js').read_text()

# strip the build-note comment line from the shipped userscript header block
head = "\n".join(l for l in head.splitlines() if not l.startswith('// DURNITI userscript header'))

(HERE / 'durniti.user.js').write_text(head + "\n" + core)
print('durniti.user.js', len(head + core), 'bytes')

asset = HERE / 'android/app/src/main/assets'
asset.mkdir(parents=True, exist_ok=True)
shutil.copy(HERE / 'durniti-core.js', asset / 'durniti-core.js')
print('android asset synced')
