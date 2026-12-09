const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const root = process.cwd();
const electronDir = path.join(root, 'node_modules', 'electron');
const pathTxt = path.join(electronDir, 'path.txt');

let isHealthy = false;
if (fs.existsSync(pathTxt)) {
  const rel = fs.readFileSync(pathTxt, 'utf-8').trim();
  if (rel && fs.existsSync(path.join(electronDir, rel))) {
    isHealthy = true;
  }
}

if (!isHealthy) {
  console.log('[Electron Check] node_modules/electron/path.txt thiếu hoặc cài dở — đang dọn và cài lại Electron...');
  if (fs.existsSync(electronDir)) {
    fs.rmSync(electronDir, { recursive: true, force: true });
  }
  execSync('npm install electron --save-dev --legacy-peer-deps', {
    cwd: root,
    stdio: 'inherit',
  });

  const builderDir = path.join(root, 'node_modules', 'electron-builder');
  if (!fs.existsSync(builderDir)) {
    execSync('npm install electron-builder --save-dev --legacy-peer-deps', {
      cwd: root,
      stdio: 'inherit',
    });
  }
} else {
  console.log('[Electron Check] Electron hợp lệ (node_modules/electron/path.txt OK).');
}
