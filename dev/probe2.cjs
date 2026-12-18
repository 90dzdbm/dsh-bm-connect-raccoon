const fs = require('node:fs');
const path = require('node:path');
const scope = path.resolve(process.env.DSH_INSTALL_DIR, '..');
for (const pkg of ['dsh-llm', 'dsh-credentials', 'dsh-credentials-local', 'dsh-settings', 'dsh-llm-pi-ai', 'dsh-client-ui-settings', 'dsh-client-ui-settings-general', 'dsh-client-ui-settings-models', 'dsh-api-settings-controller', 'dsh-schedule', 'dsh-llm-deepseek']) {
  const root = path.join(scope, pkg, 'src');
  if (!fs.existsSync(root)) { console.log(pkg, 'NO SRC'); continue; }
  console.log('##', pkg);
  for (const f of fs.readdirSync(root, { recursive: true })) {
    const fp = path.join(root, f);
    let st; try { st = fs.statSync(fp); } catch { continue; }
    if (st.isFile()) console.log(String(st.size).padStart(7), f);
  }
  const lroot = path.join(scope, pkg, 'lib');
  if (fs.existsSync(lroot)) {
    const extra = fs.readdirSync(lroot, { recursive: true }).filter((f) => /client|settings|locale\/zh/i.test(f)).slice(0, 30);
    console.log('  lib:', extra.join(', '));
  }
}
