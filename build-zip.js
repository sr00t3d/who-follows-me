#!/usr/bin/env node

/**
 * Script de empacotamento da extensão Who Follows Me? para a Chrome Web Store
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const rootDir = __dirname;
const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
const version = manifest.version || "1.0.0";
const outputZip = path.join(rootDir, `who-follows-me-v${version}.zip`);

const filesToInclude = [
  "manifest.json",
  "background.js",
  "contentScript.js",
  "contentScript.css",
  "sidepanel.html",
  "sidepanel.js",
  "sidepanel.css",
  "icon16.png",
  "icon48.png",
  "icon128.png",
  "LICENSE",
  "README.md",
  "README-ptbr.md",
  "_locales/en/messages.json",
  "_locales/pt_BR/messages.json",
  "_locales/es/messages.json"
];

console.log(`📦 Empacotando Who Follows Me? v${version}...`);

if (fs.existsSync(outputZip)) {
  fs.unlinkSync(outputZip);
}

try {
  // Cria o zip via python3 zipfile nativo (sem dependências)
  const pyScript = `
import zipfile, os
files = ${JSON.stringify(filesToInclude)}
out_path = r'''${outputZip}'''
root_dir = r'''${rootDir}'''

with zipfile.ZipFile(out_path, 'w', zipfile.ZIP_DEFLATED) as zf:
    for f in files:
        full_p = os.path.join(root_dir, f)
        if os.path.exists(full_p):
            zf.write(full_p, arcname=f)
            print(f"  + {f}")
`;
  execSync(`python3 -c "${pyScript.replace(/"/g, '\\"')}"`, { cwd: rootDir, stdio: "inherit" });

  const stats = fs.statSync(outputZip);
  console.log(`\n✅ Pacote gerado com sucesso: ${outputZip}`);
  console.log(`📏 Tamanho do arquivo: ${(stats.size / 1024).toFixed(1)} KB\n`);
} catch (err) {
  console.error("❌ Falha ao criar arquivo ZIP:", err.message);
  process.exit(1);
}
