const fs = require('node:fs');
const path = require('node:path');
const scope = path.resolve(process.env.DSH_INSTALL_DIR, '..');
const src = path.join(scope, 'dsh-agent-preset', 'skills', 'dsh-doc');
const dst = path.join(process.env.TEMP, 'dsh-bm-connect-raccoon-ref', 'dsh-doc');
let n = 0;
for (const rel of fs.readdirSync(src, { recursive: true })) {
  const s = path.join(src, rel);
  let st; try { st = fs.statSync(s); } catch { continue; }
  if (!st.isFile()) continue;
  const d = path.join(dst, rel);
  fs.mkdirSync(path.dirname(d), { recursive: true });
  fs.copyFileSync(s, d);
  n++;
}
console.log(dst, 'files=' + n);
