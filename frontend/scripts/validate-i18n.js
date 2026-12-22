#!/usr/bin/env node
/**
 * validate-i18n.js — Issue #1207
 *
 * CI lint step: validates that all keys present in the English (en) locale
 * are also present in every other supported locale (sw, etc.).
 *
 * Usage:
 *   node scripts/validate-i18n.js
 *
 * Exit code 1 if any missing keys are found, 0 otherwise.
 */

const fs = require('fs');
const path = require('path');

// (see scripts/check-case-collisions.js for the case-only filename lint)

const LOCALES_DIR = path.resolve(__dirname, '../public/locales');
const BASE_LOCALE = 'en';
const SRC_DIR = path.resolve(__dirname, '../src');

/**
 * Flow namespaces that must be fully translated (Issue #1731).
 * Any key referenced from these namespaces must exist in every locale.
 */
const REQUIRED_FLOW_NAMESPACES = ['wizard', 'dashboard', 'repay'];

/** Recursively collect all source files under a directory. */
function collectSourceFiles(dir) {
  const files = [];
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(full));
    } else if (/\.(jsx?|tsx?)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

/**
 * Scan component sources for translation key references such as
 * t('wizard.step1.title') or t("dashboard.summary.total").
 * Returns a Map of namespace -> Set of dotted keys (namespace prefix stripped).
 */
function collectReferencedKeys() {
  const refs = new Map();
  const pattern = /\bt\(\s*['"`]([A-Za-z0-9_-]+)\.([A-Za-z0-9_.-]+)['"`]/g;

  for (const file of collectSourceFiles(SRC_DIR)) {
    const content = fs.readFileSync(file, 'utf8');
    let match;
    while ((match = pattern.exec(content)) !== null) {
      const [, ns, key] = match;
      if (!refs.has(ns)) refs.set(ns, new Set());
      refs.get(ns).add(key);
    }
  }
  return refs;
}

/** Recursively collect all dotted key paths from a nested object. */
function collectKeys(obj, prefix = '') {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectKeys(v, fullKey));
    } else {
      keys.push(fullKey);
    }
  }
  return keys;
}

function loadJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    console.error(`  ✗ Failed to parse ${filePath}: ${err.message}`);
    process.exit(1);
  }
}

const locales = fs
  .readdirSync(LOCALES_DIR)
  .filter((d) => fs.statSync(path.join(LOCALES_DIR, d)).isDirectory());

const namespaces = fs
  .readdirSync(path.join(LOCALES_DIR, BASE_LOCALE))
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

let hasErrors = false;

console.log(`\n🌐  Validating i18n translation files (base: ${BASE_LOCALE})\n`);

for (const ns of namespaces) {
  const baseFile = path.join(LOCALES_DIR, BASE_LOCALE, `${ns}.json`);
  const baseData = loadJson(baseFile);
  const baseKeys = collectKeys(baseData);

  console.log(`  Namespace: ${ns} (${baseKeys.length} keys in ${BASE_LOCALE})`);

  for (const locale of locales) {
    if (locale === BASE_LOCALE) continue;

    const targetFile = path.join(LOCALES_DIR, locale, `${ns}.json`);
    if (!fs.existsSync(targetFile)) {
      console.error(`    ✗ [${locale}] Missing file: ${targetFile}`);
      hasErrors = true;
      continue;
    }

    const targetData = loadJson(targetFile);
    const targetKeys = new Set(collectKeys(targetData));
    const missing = baseKeys.filter((k) => !targetKeys.has(k));

    if (missing.length === 0) {
      console.log(`    ✓ [${locale}] All keys present`);
    } else {
      console.error(`    ✗ [${locale}] Missing ${missing.length} key(s):`);
      missing.forEach((k) => console.error(`        - ${k}`));
      hasErrors = true;
    }
  }
}

// --- Referenced-key validation (Issue #1731) -----------------------------
const referenced = collectReferencedKeys();

if (referenced.size > 0) {
  console.log('\n🔎  Checking translation keys referenced in components\n');
}

for (const [ns, keys] of referenced.entries()) {
  const baseFile = path.join(LOCALES_DIR, BASE_LOCALE, `${ns}.json`);
  const isRequiredFlow = REQUIRED_FLOW_NAMESPACES.includes(ns);

  if (!fs.existsSync(baseFile)) {
    if (isRequiredFlow) {
      console.error(`  ✗ [${ns}] Required flow namespace has no ${BASE_LOCALE} file`);
      hasErrors = true;
    } else {
      console.warn(`  ⚠ [${ns}] Referenced namespace has no ${BASE_LOCALE} file — skipping`);
    }
    continue;
  }

  const baseKeys = new Set(collectKeys(loadJson(baseFile)));
  const missingInBase = [...keys].filter((k) => !baseKeys.has(k));

  if (missingInBase.length > 0) {
    console.error(`  ✗ [${ns}] ${missingInBase.length} referenced key(s) missing in ${BASE_LOCALE}:`);
    missingInBase.forEach((k) => console.error(`        - ${ns}.${k}`));
    hasErrors = true;
  }

  for (const locale of locales) {
    if (locale === BASE_LOCALE) continue;

    const targetFile = path.join(LOCALES_DIR, locale, `${ns}.json`);
    if (!fs.existsSync(targetFile)) {
      // Missing file already reported in the namespace pass above.
      continue;
    }

    const targetKeys = new Set(collectKeys(loadJson(targetFile)));
    const missing = [...keys].filter((k) => !targetKeys.has(k));

    if (missing.length > 0) {
      console.error(`  ✗ [${ns}] [${locale}] ${missing.length} referenced key(s) missing:`);
      missing.forEach((k) => console.error(`        - ${ns}.${k}`));
      hasErrors = true;
    }
  }
}

if (hasErrors) {
  console.error('\n❌  i18n validation failed — fix missing keys above.\n');
  process.exit(1);
} else {
  console.log('\n✅  All translation keys are present.\n');
  process.exit(0);
}
