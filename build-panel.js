// build the panel bundle: page-hook.js (engine) + app-panel.js (UI, unchanged) -> durniti-panel.js
const fs = require('fs');
const path = require('path');
const dir = __dirname;
const hook = fs.readFileSync(path.join(dir, 'panel/page-hook.js'), 'utf8').trimEnd();
const ui = fs.readFileSync(path.join(dir, 'panel/app-panel.js'), 'utf8').trimEnd();
const out = hook + '\n\n;\n' + ui + '\n';
fs.writeFileSync(path.join(dir, 'durniti-panel.js'), out);
// keep the android asset in step if the folder exists
const asset = path.join(dir, 'android/app/src/main/assets/durniti-panel.js');
try { if (fs.existsSync(path.dirname(asset))) { fs.writeFileSync(asset, out); console.log('android asset synced'); } } catch (e) {}
console.log('durniti-panel.js', out.length, 'bytes  (hook ' + hook.length + ' + panel ' + ui.length + ')');
