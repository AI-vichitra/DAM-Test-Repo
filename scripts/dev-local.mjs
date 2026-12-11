import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));

const ignoreIndexPath = resolve(projectRoot, 'node_modules/ignore/index.js');
if (existsSync(ignoreIndexPath)) {
  try {
    let content = readFileSync(ignoreIndexPath, 'utf8');
    if (content.includes('if (checkPath.isNotRelative(path)) {')) {
      content = content.replace(
        'if (checkPath.isNotRelative(path)) {',
        'if (false && checkPath.isNotRelative(path)) {'
      );
      writeFileSync(ignoreIndexPath, content, 'utf8');
      console.log('[dev-local] Patched node_modules/ignore/index.js for Windows absolute paths');
    }
  } catch (e) {
    console.warn('[dev-local] Could not patch ignore/index.js:', e.message);
  }
}

process.env.HOME = resolve(projectRoot, '.data');
process.env.USERPROFILE = resolve(projectRoot, '.data');

function loadDotEnv(fileName) {
  const filePath = resolve(projectRoot, fileName);
  if (!existsSync(filePath)) return;
  const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv('.env');
loadDotEnv('.env.local');

// Pre-clean .output and .nuxt to avoid Windows EPERM file-lock and path ignore errors
const outputDir = resolve(projectRoot, '.output');
const nuxtDir = resolve(projectRoot, '.nuxt');
if (existsSync(outputDir)) {
  try {
    rmSync(outputDir, { recursive: true, force: true });
    console.log('[dev-local] Cleaned .output directory');
  } catch (e) {
    console.warn('[dev-local] Could not clean .output (may be locked):', e.message);
  }
}
if (existsSync(nuxtDir)) {
  try {
    rmSync(nuxtDir, { recursive: true, force: true });
    console.log('[dev-local] Cleaned .nuxt directory');
  } catch (e) {
    console.warn('[dev-local] Could not clean .nuxt (may be locked):', e.message);
  }
}

const nuxtCli = fileURLToPath(new URL('../node_modules/nuxt/bin/nuxt.mjs', import.meta.url));

const superAdminEmail = process.env.SUPERADMIN_EMAIL;
const superAdminPassword = process.env.SUPERADMIN_PASSWORD;
const superAdminSessionPassword = process.env.SUPERADMIN_SESSION_PASSWORD;

console.log('[dev-local] Main portal: http://127.0.0.1:3000/ or http://localhost:3000/');
console.log('[dev-local] Super Admin portal: http://127.0.0.1:3000/superadmin/login');
if (superAdminEmail && superAdminPassword) {
  console.log(`[dev-local] Super Admin email: ${superAdminEmail}`);
} else {
  console.warn('[dev-local] SUPERADMIN_EMAIL or SUPERADMIN_PASSWORD is not set in .env; Super Admin login is disabled.');
}

const child = spawn(process.execPath, [nuxtCli, "dev", "--host", "127.0.0.1", "--port", "3000"], {
  env: {
    ...process.env,
    HOME: resolve(projectRoot, '.data'),
    USERPROFILE: resolve(projectRoot, '.data'),
    NITRO_PRESET: "node-server",
    ...(process.env.DATABASE_URL
      ? { DATABASE_URL: process.env.DATABASE_URL }
      : { DATABASE_PATH: process.env.DATABASE_PATH || "./data/sqlite.db" }),
    ...(superAdminEmail ? { SUPERADMIN_EMAIL: superAdminEmail } : {}),
    ...(superAdminPassword ? { SUPERADMIN_PASSWORD: superAdminPassword } : {}),
    ...(superAdminSessionPassword ? { SUPERADMIN_SESSION_PASSWORD: superAdminSessionPassword } : {}),
  },
  stdio: "inherit",
  shell: false,
});

child.once('error', (error) => {
  process.stderr.write(`Dev server failed to start: ${error.message}\n`);
  process.exitCode = 1;
});

child.once('exit', (code, signal) => {
  if (signal) {
    process.stderr.write(`Dev server stopped by signal ${signal}.\n`);
    process.exitCode = 1;
    return;
  }
  process.exitCode = code ?? 1;
});

