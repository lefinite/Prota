import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const skipRuntime = args.has('--no-runtime');

if (process.platform !== 'darwin') {
  console.error('build-macos-app.mjs must be run on macOS.');
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version || '1.0.0';

const distDir = path.join(root, 'dist');
const appBundle = path.join(distDir, 'Prota.app');
const contentsDir = path.join(appBundle, 'Contents');
const macosDir = path.join(contentsDir, 'MacOS');
const resourcesDir = path.join(contentsDir, 'Resources');
const bundledAppDir = path.join(resourcesDir, 'app');
const bundledRuntimeDir = path.join(resourcesDir, 'runtime');

const PRODUCT_DIRS = [
  'portal',
  'server',
  'scripts',
  'src/templates',
  'src/canvas-runtime',
  'tools',
  '.claude/skills',
  'assets',
  'design-system',
  'integrations/pi',
];

const PRODUCT_FILES = [
  'package.json',
  'package-lock.json',
  'pi-version.json',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'AGENTS.md',
  'data/agent-provider-presets.json',
  'data/agent-sdk-extension.mjs',
  'data/templates.json',
];

const EXCLUDED_NAMES = new Set([
  '__pycache__',
  '.DS_Store',
  '.git',
  '.readify-skills.json',
  'user-preferences.md',
  'skill-backups',
]);

function shouldCopy(src) {
  const base = path.basename(src);
  if (EXCLUDED_NAMES.has(base)) return false;
  if (base.endsWith('.pyc') || base.includes('.sync-conflict-')) return false;
  return true;
}

function copyEntry(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, {
    recursive: true,
    verbatimSymlinks: true,
    filter: shouldCopy,
  });
}

console.log('1/5 Cleaning dist/Prota.app ...');
fs.rmSync(appBundle, { recursive: true, force: true });
fs.mkdirSync(macosDir, { recursive: true });
fs.mkdirSync(bundledAppDir, { recursive: true });

console.log('2/5 Compiling native Swift host ...');
execFileSync(
  'swiftc',
  ['-O', path.join(root, 'scripts/prota-host-macos.swift'), '-o', path.join(macosDir, 'Prota')],
  { cwd: root, stdio: 'inherit' }
);

const iconSource = path.join(root, 'Protadev.app/Contents/Resources/Prota.icns');
if (fs.existsSync(iconSource)) {
  fs.copyFileSync(iconSource, path.join(resourcesDir, 'Prota.icns'));
}

const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>CFBundleExecutable</key>
\t<string>Prota</string>
\t<key>CFBundleIdentifier</key>
\t<string>app.prota.launcher</string>
\t<key>CFBundleName</key>
\t<string>Prota</string>
\t<key>CFBundleDisplayName</key>
\t<string>Prota</string>
\t<key>CFBundlePackageType</key>
\t<string>APPL</string>
\t<key>CFBundleShortVersionString</key>
\t<string>${version}</string>
\t<key>CFBundleVersion</key>
\t<string>1</string>
\t<key>CFBundleIconFile</key>
\t<string>Prota.icns</string>
\t<key>NSHighResolutionCapable</key>
\t<true/>
\t<key>NSAppTransportSecurity</key>
\t<dict>
\t\t<key>NSAllowsLocalNetworking</key>
\t\t<true/>
\t</dict>
</dict>
</plist>
`;
fs.writeFileSync(path.join(contentsDir, 'Info.plist'), infoPlist, 'utf8');

console.log('3/5 Copying product sources and dependencies ...');
for (const dir of PRODUCT_DIRS) {
  copyEntry(path.join(root, dir), path.join(bundledAppDir, dir));
}
for (const file of PRODUCT_FILES) {
  copyEntry(path.join(root, file), path.join(bundledAppDir, file));
}

const piRuntime = path.join(root, 'runtime/pi');
if (fs.existsSync(piRuntime)) {
  execFileSync('node', [path.join(root, 'scripts/verify-pi.mjs')], { cwd: root, stdio: 'inherit' });
  copyEntry(piRuntime, path.join(bundledAppDir, 'runtime/pi'));
} else {
  console.warn('Warning: runtime/pi not found; run npm run pi:build for a complete bundle.');
}

const nodeModules = path.join(root, 'node_modules');
if (fs.existsSync(nodeModules)) {
  copyEntry(nodeModules, path.join(bundledAppDir, 'node_modules'));
}

const bundledRuntimes = [];
if (!skipRuntime) {
  console.log('4/5 Checking local managed runtimes to bundle ...');
  const configDir = process.env.READIFY_CONFIG_DIR || path.join(os.homedir(), '.config/prota');
  const localRuntimeDir = path.join(configDir, 'runtime');
  for (const name of ['node', 'python']) {
    const src = path.join(localRuntimeDir, name);
    if (fs.existsSync(src)) {
      fs.mkdirSync(bundledRuntimeDir, { recursive: true });
      fs.cpSync(src, path.join(bundledRuntimeDir, name), { recursive: true, verbatimSymlinks: true });
      bundledRuntimes.push(name);
    }
  }
}

console.log('5/5 Signing dist/Prota.app ...');
execFileSync('codesign', ['--force', '--deep', '--sign', '-', appBundle], { stdio: 'inherit' });

const size = execFileSync('du', ['-sh', appBundle], { encoding: 'utf8' }).trim().split(/\s+/)[0];
console.log(`\nBuilt standalone app: ${appBundle} (${size})`);
if (bundledRuntimes.length > 0) {
  console.log(`Bundled runtimes: ${bundledRuntimes.join(', ')}`);
} else {
  console.log('Bundled runtimes: none (will use system or download on first launch)');
}
