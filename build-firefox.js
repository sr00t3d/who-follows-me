#!/usr/bin/env node
/** Empacotamento Firefox (AMO): mesmo código, manifest adaptado.
 * Firefox MV3 usa background.scripts (event page), exige gecko.id e
 * declaração de coleta de dados (nenhuma: tudo local). */
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const rootDir = __dirname;
const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
const version = manifest.version;
const outputZip = path.join(rootDir, `who-follows-me-firefox-v${version}.zip`);
const ff = { ...manifest };
ff.background = { scripts: ["background.js"] };
// Firefox usa sidebar_action em vez de sidePanel do Chrome/Edge.
delete ff.side_panel;
ff.permissions = (ff.permissions || []).filter((permission) => permission !== "sidePanel");
ff.sidebar_action = {
  default_panel: "sidepanel.html",
  default_title: "Who Follows Me?",
  default_icon: { 16: "icon16.png", 48: "icon48.png" },
};
ff.browser_specific_settings = {
  gecko: {
    id: "who-follows-me@perciocastelo.com.br",
    strict_min_version: "128.0",
    data_collection_permissions: { required: ["none"] },
  },
};
const files = ["background.js","contentScript.js","contentScript.css","sidepanel.html","sidepanel.js","sidepanel.css","icon16.png","icon48.png","icon128.png","LICENSE","README.md","README-ptbr.md","_locales/en/messages.json","_locales/pt_BR/messages.json","_locales/es/messages.json"];
fs.writeFileSync(path.join(rootDir, ".manifest-firefox.json"), JSON.stringify(ff, null, 2));
const py = `
import zipfile, os, json
files = ${JSON.stringify(files)}
manifest = open(os.path.join(r'''${rootDir}''', '.manifest-firefox.json')).read()
with zipfile.ZipFile(r'''${outputZip}''', 'w', zipfile.ZIP_DEFLATED) as zf:
    zf.writestr('manifest.json', manifest)
    for f in files:
        p = os.path.join(r'''${rootDir}''', f)
        if os.path.exists(p): zf.write(p, arcname=f); print('  +', f)
`;
if (fs.existsSync(outputZip)) fs.unlinkSync(outputZip);
execSync(`python3 -c "${py.replace(/"/g, '\\"')}"`, { cwd: rootDir, stdio: "inherit" });
console.log(`Firefox v${version}: ${outputZip} (${(fs.statSync(outputZip).size/1024).toFixed(1)} KB)`);
