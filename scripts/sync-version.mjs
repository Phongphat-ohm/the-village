import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const SEMVER_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const root = resolve(import.meta.dirname, "..");

const pkgPath = resolve(root, "package.json");
const cargoPath = resolve(root, "Cargo.toml");
const tauriPath = resolve(root, "src-tauri/tauri.conf.json");

const pkgRaw = readFileSync(pkgPath, "utf-8");
const pkg = JSON.parse(pkgRaw);

const requestedVersion = process.argv[2]?.trim().replace(/^v/, "");
const targetVersion = requestedVersion || pkg.version;

if (!SEMVER_RE.test(targetVersion)) {
  console.error(`Invalid SemVer version: "${targetVersion}" (expected e.g. 1.2.0)`);
  process.exit(1);
}

const updated = [];

// 1. package.json (only if explicit version passed and differs)
if (pkg.version !== targetVersion) {
  const nextPkg = pkgRaw.replace(
    /("version"\s*:\s*")([^"]+)(")/,
    `$1${targetVersion}$3`
  );
  writeFileSync(pkgPath, nextPkg, "utf-8");
  updated.push(`package.json (${pkg.version} -> ${targetVersion})`);
}

// 2. Cargo.toml ([workspace.package] version)
const cargoRaw = readFileSync(cargoPath, "utf-8");
const cargoMatch = cargoRaw.match(/(\[workspace\.package\][\s\S]*?^version\s*=\s*")([^"]+)(")/m);
if (!cargoMatch) {
  console.error("Could not find version in [workspace.package] of Cargo.toml");
  process.exit(1);
}
if (cargoMatch[2] !== targetVersion) {
  const nextCargo = cargoRaw.replace(
    /(\[workspace\.package\][\s\S]*?^version\s*=\s*")([^"]+)(")/m,
    `$1${targetVersion}$3`
  );
  writeFileSync(cargoPath, nextCargo, "utf-8");
  updated.push(`Cargo.toml (${cargoMatch[2]} -> ${targetVersion})`);
}

// 3. src-tauri/tauri.conf.json
const tauriRaw = readFileSync(tauriPath, "utf-8");
const tauri = JSON.parse(tauriRaw);
if (tauri.version !== targetVersion) {
  const nextTauri = tauriRaw.replace(
    /("version"\s*:\s*")([^"]+)(")/,
    `$1${targetVersion}$3`
  );
  writeFileSync(tauriPath, nextTauri, "utf-8");
  updated.push(`src-tauri/tauri.conf.json (${tauri.version} -> ${targetVersion})`);
}

if (updated.length === 0) {
  console.log(`All manifests are already in sync at v${targetVersion}`);
} else {
  console.log(`Synced version to v${targetVersion}:`);
  for (const item of updated) console.log(`  - ${item}`);
}
