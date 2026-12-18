const fs = require('node:fs');
const path = require('node:path');
const scope = path.resolve(process.env.DSH_INSTALL_DIR, '..');
const names = fs.readdirSync(scope).filter((n) => fs.statSync(path.join(scope, n)).isDirectory());
console.log('count', names.length);
console.log(names.filter((n) => /typert|remote|gateway|command|interaction|credential|settings|storage|model|api-|config|host-|ui-settings|locale/.test(n)).join('\n'));
