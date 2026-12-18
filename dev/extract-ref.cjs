// Dev-only: copy DSH package sources from app.asar to a temp REF_DIR for grepping.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const scope = path.resolve(process.env.DSH_INSTALL_DIR, '..');
const out = process.argv[2] || path.join(os.tmpdir(), 'dsh-bm-connect-raccoon-ref');
const pkgs = process.argv.slice(3);
if (!pkgs.length) { console.error('usage: node extract-ref.cjs <outDir> <pkg> [pkg...]'); process.exit(1); }
let total = 0;
for (const pkg of pkgs) {
  const root = path.join(scope, pkg, 'src');
  if (!fs.existsSync(root)) { console.log('no src:', pkg); continue; }
  for (const rel of fs.readdirSync(root, { recursive: true })) {
    const src = path.join(root, rel);
    let st; try { st = fs.statSync(src); } catch { continue; }
    if (!st.isFile()) continue;
    const dst = path.join(out, pkg, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    total += st.size;
  }
  for (const extra of ['README.md', 'package.json']) {
    const f = path.join(scope, pkg, extra);
    if (fs.existsSync(f)) fs.copyFileSync(f, path.join(out, pkg, extra));
  }
  console.log('copied', pkg);
}
console.log('REF_DIR=' + out, 'bytes=' + total);
