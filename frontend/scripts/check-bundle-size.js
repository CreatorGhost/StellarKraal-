#!/usr/bin/env node
/**
 * check-bundle-size.js — Issue #1725
 *
 * Enforces a bundle size budget on the Next.js production build output.
 * Reads the build manifests in `.next/` and sums the gzipped size of every
 * client JS chunk referenced by the app, failing (exit 1) when the total
 * exceeds the budget configured in `bundle-size-budget.json`.
 *
 * Usage: node scripts/check-bundle-size.js [--budget <kb>]
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const root = path.resolve(__dirname, '..');
const nextDir = path.join(root, '.next');
const budgetFile = path.join(root, 'bundle-size-budget.json');

function readBudget() {
  const argIndex = process.argv.indexOf('--budget');
  if (argIndex !== -1 && process.argv[argIndex + 1]) {
    return Number(process.argv[argIndex + 1]);
  }
  if (fs.existsSync(budgetFile)) {
    const parsed = JSON.parse(fs.readFileSync(budgetFile, 'utf8'));
    if (typeof parsed.maxTotalKb === 'number') return parsed.maxTotalKb;
  }
  return 250;
}

function collectChunkFiles() {
  const files = new Set();
  const manifestDir = path.join(nextDir, 'static');
  const manifests = [
    path.join(nextDir, 'build-manifest.json'),
    path.join(nextDir, 'app-build-manifest.json'),
  ];

  for (const manifestPath of manifests) {
    if (!fs.existsSync(manifestPath)) continue;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const walk = (value) => {
      if (typeof value === 'string') {
        if (value.endsWith('.js')) files.add(value.replace(/^\/_next\//, ''));
      } else if (Array.isArray(value)) {
        value.forEach(walk);
      } else if (value && typeof value === 'object') {
        Object.values(value).forEach(walk);
      }
    };
    walk(manifest);
  }

  // Fallback: scan the static chunks directory when manifests are absent.
  if (files.size === 0 && fs.existsSync(manifestDir)) {
    const scan = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) scan(full);
        else if (entry.name.endsWith('.js')) {
          files.add(path.relative(nextDir, full).split(path.sep).join('/'));
        }
      }
    };
    scan(manifestDir);
  }

  return [...files];
}

function gzipSize(filePath) {
  return zlib.gzipSync(fs.readFileSync(filePath)).length;
}

function main() {
  if (!fs.existsSync(nextDir)) {
    console.error('No .next build output found. Run `npm run build` first.');
    process.exit(1);
  }

  const budgetKb = readBudget();
  const chunks = collectChunkFiles();
  if (chunks.length === 0) {
    console.error('No client JS chunks found in .next build output.');
    process.exit(1);
  }

  let totalBytes = 0;
  const rows = [];
  for (const chunk of chunks) {
    const filePath = path.join(nextDir, chunk);
    if (!fs.existsSync(filePath)) continue;
    const size = gzipSize(filePath);
    totalBytes += size;
    rows.push({ chunk, kb: size / 1024 });
  }

  rows.sort((a, b) => b.kb - a.kb);
  const totalKb = totalBytes / 1024;
  const passed = totalKb <= budgetKb;

  console.log('Bundle size budget check (gzipped client JS)');
  console.log('---------------------------------------------');
  for (const row of rows.slice(0, 10)) {
    console.log(`${row.kb.toFixed(1).padStart(8)} KB  ${row.chunk}`);
  }
  console.log('---------------------------------------------');
  console.log(
    `Total: ${totalKb.toFixed(1)} KB / budget ${budgetKb} KB — ${passed ? 'PASS' : 'FAIL'}`
  );

  if (process.env.GITHUB_STEP_SUMMARY) {
    const summary = [
      '## Bundle Size Budget',
      '',
      `**Total (gzipped):** ${totalKb.toFixed(1)} KB / ${budgetKb} KB — ${passed ? 'PASS' : 'FAIL'}`,
      '',
      '| Chunk | Size (KB) |',
      '|---|---:|',
      ...rows.slice(0, 10).map((r) => `| ${r.chunk} | ${r.kb.toFixed(1)} |`),
      '',
    ].join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  }

  if (!passed) {
    console.error(
      `Bundle size budget exceeded by ${(totalKb - budgetKb).toFixed(1)} KB. ` +
        'Reduce client JS or raise maxTotalKb in bundle-size-budget.json.'
    );
    process.exit(1);
  }
}

main();
