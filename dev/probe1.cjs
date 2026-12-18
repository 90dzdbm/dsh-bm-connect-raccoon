// Dev-only probe: list DSH packages relevant to this plugin.
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.DSH_INSTALL_DIR;
const scopeDir = path.resolve(dir, '..');
console.log('dsh dir:', dir);
console.log('dsh version:', JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version);
const names = fs.readdirSync(scopeDir).filter((n) => /llm|credential|setting|schedule|api-gateway|remote/i.test(n));
console.log(names.join('\n'));
for (const n of names) {
  if (/llm/.test(n)) {
    const pkg = path.join(scopeDir, n);
    console.log('--', n, JSON.stringify(JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).exports || {}));
    const walk = (p, depth) => { if (depth > 2) return; for (const e of fs.readdirSync(p, { withFileTypes: true })) { if (e.name === 'node_modules') continue; const fp = path.join(p, e.name); console.log(e.isDirectory() ? 'D ' + fp : 'F ' + fp); if (e.isDirectory()) walk(fp, depth + 1); } };
    walk(pkg, 0);
  }
}
