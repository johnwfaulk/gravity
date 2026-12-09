#!/usr/bin/env node
/**
 * Universal Gravity installer / dev linker.
 *
 * Usage:
 *   node scripts/link-vault.mjs --install-agy-plugin
 *   node scripts/link-vault.mjs /path/to/any/obsidian-vault
 *   node scripts/link-vault.mjs /path/to/any/obsidian-vault --install-agy-plugin
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const distDir = path.join(repoRoot, "obsidian-plugin", "dist");
const agyPluginSrc = path.join(repoRoot, "agy-plugin");

const args = process.argv.slice(2);
const shouldInstallAgy = args.includes("--install-agy-plugin");
const vaultArg = args.find((a) => !a.startsWith("--"));

if (!shouldInstallAgy && !vaultArg) {
  console.log(`Gravity Vault Linker

Usage:
  npm run install:agy-plugin                 Install agy-plugin globally (~/.gemini/config/plugins/gravity-obsidian)
  npm run link:vault -- /path/to/vault       Symlink built Obsidian plugin into any vault
  node scripts/link-vault.mjs /path/to/vault --install-agy-plugin
`);
  process.exit(0);
}

function ensureSymlink(target, linkPath) {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  try {
    const stat = fs.lstatSync(linkPath);
    if (stat.isSymbolicLink() || stat.isFile()) {
      fs.unlinkSync(linkPath);
    } else if (stat.isDirectory()) {
      console.error(`Refusing to overwrite existing real directory: ${linkPath}`);
      process.exit(1);
    }
  } catch {
    // linkPath does not exist yet
  }
  fs.symlinkSync(target, linkPath);
}

if (shouldInstallAgy) {
  const globalPluginDest = path.join(os.homedir(), ".gemini", "config", "plugins", "gravity-obsidian");
  ensureSymlink(agyPluginSrc, globalPluginDest);
  console.log(`Linked Antigravity plugin:\n  ${globalPluginDest} -> ${agyPluginSrc}`);
}

if (vaultArg) {
  const vaultRoot = path.resolve(vaultArg);
  if (!fs.existsSync(vaultRoot) || !fs.statSync(vaultRoot).isDirectory()) {
    console.error(`Vault directory does not exist: ${vaultRoot}`);
    process.exit(1);
  }
  if (!fs.existsSync(path.join(distDir, "main.js"))) {
    console.error(`Built plugin not found at ${distDir}. Run \`npm run build\` first.`);
    process.exit(1);
  }

  const obsidianPluginsDir = path.join(vaultRoot, ".obsidian", "plugins");
  fs.mkdirSync(obsidianPluginsDir, { recursive: true });
  const pluginLink = path.join(obsidianPluginsDir, "gravity-agent");
  ensureSymlink(distDir, pluginLink);

  console.log(`Linked Obsidian plugin into vault:\n  ${pluginLink} -> ${distDir}`);
  console.log("Open Obsidian -> Settings -> Community Plugins -> enable 'Gravity Agent'.");
}
