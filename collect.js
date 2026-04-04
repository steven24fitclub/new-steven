'use strict';

/**
 * collect.js — interactive sample collector
 *
 * Run: node collect.js
 * Paste emails/docs one at a time. When done, it automatically runs the analysis.
 */

const readline = require('readline');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const EMAILS_DIR = path.join(__dirname, 'samples', 'emails');
const DOCS_DIR   = path.join(__dirname, 'samples', 'docs');

fs.mkdirSync(EMAILS_DIR, { recursive: true });
fs.mkdirSync(DOCS_DIR,   { recursive: true });

function countExisting(dir) {
  return fs.readdirSync(dir).filter(f => f.endsWith('.txt') && f !== 'README.txt').length;
}

function saveFile(dir, prefix, index, content) {
  const filename = path.join(dir, `${prefix}-${index}.txt`);
  fs.writeFileSync(filename, content.trim(), 'utf-8');
  return filename;
}

async function collectSamples() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q) => new Promise(res => rl.question(q, res));

  console.clear();
  console.log('╔═══════════════════════════════════════════════╗');
  console.log('║   Write Like Steven — Sample Collector        ║');
  console.log('╚═══════════════════════════════════════════════╝');
  console.log();
  console.log('This will ask you to paste your writing samples.');
  console.log('After you paste each one, type DONE on its own line and hit Enter.');
  console.log();

  let emailIndex = countExisting(EMAILS_DIR) + 1;
  let docIndex   = countExisting(DOCS_DIR)   + 1;
  let emailCount = emailIndex - 1;
  let docCount   = docIndex   - 1;

  if (emailCount > 0 || docCount > 0) {
    console.log(`Already collected: ${emailCount} email(s), ${docCount} doc(s).`);
    console.log();
  }

  // ── Collect emails ──────────────────────────────────────────────────────────
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('EMAILS  (aim for 10–50 sent emails)');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log();
  console.log('How to get an email:');
  console.log('  1. Open Gmail → Sent');
  console.log('  2. Click an email you wrote');
  console.log('  3. Select the body text → Copy (Ctrl+C / Cmd+C)');
  console.log('  4. Come back here and paste it');
  console.log();

  while (true) {
    console.log(`─── Email #${emailIndex} ─────────────────────────────────`);
    console.log('Paste the email body below, then type DONE on a new line.');
    console.log('Or type SKIP to move on to documents.\n');

    const lines = [];
    while (true) {
      const line = await ask('');
      if (line.trim().toUpperCase() === 'DONE') break;
      if (line.trim().toUpperCase() === 'SKIP') {
        lines.length = 0;
        lines.push('__SKIP__');
        break;
      }
      lines.push(line);
    }

    const content = lines.join('\n');
    if (content === '__SKIP__' || lines.length === 0) break;

    const saved = saveFile(EMAILS_DIR, 'email', emailIndex, content);
    emailCount++;
    emailIndex++;
    console.log(`\n  ✓ Saved (${emailCount} email${emailCount !== 1 ? 's' : ''} so far)\n`);

    if (emailCount >= 50) {
      console.log('  50 emails collected — that\'s plenty!\n');
      break;
    }

    const more = await ask('Add another email? (y/n): ');
    console.log();
    if (more.trim().toLowerCase() !== 'y') break;
  }

  // ── Collect docs ────────────────────────────────────────────────────────────
  console.log();
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('DOCUMENTS  (optional — Google Docs, memos, etc.)');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log();
  console.log('How to get a Google Doc:');
  console.log('  1. Open a doc you wrote');
  console.log('  2. File → Download → Plain Text (.txt)');
  console.log('  3. Open the downloaded file, select all, copy');
  console.log('  4. Come back here and paste it');
  console.log('  Or type SKIP to go straight to analysis.\n');

  while (true) {
    console.log(`─── Document #${docIndex} ──────────────────────────────`);
    console.log('Paste the document content below, then type DONE.');
    console.log('Or type SKIP to run the analysis now.\n');

    const lines = [];
    while (true) {
      const line = await ask('');
      if (line.trim().toUpperCase() === 'DONE') break;
      if (line.trim().toUpperCase() === 'SKIP') {
        lines.length = 0;
        lines.push('__SKIP__');
        break;
      }
      lines.push(line);
    }

    const content = lines.join('\n');
    if (content === '__SKIP__' || lines.length === 0) break;

    const saved = saveFile(DOCS_DIR, 'doc', docIndex, content);
    docCount++;
    docIndex++;
    console.log(`\n  ✓ Saved (${docCount} doc${docCount !== 1 ? 's' : ''} so far)\n`);

    if (docCount >= 10) {
      console.log('  10 docs collected — that\'s plenty!\n');
      break;
    }

    const more = await ask('Add another document? (y/n): ');
    console.log();
    if (more.trim().toLowerCase() !== 'y') break;
  }

  rl.close();

  // ── Run analysis ────────────────────────────────────────────────────────────
  console.log();
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`Total: ${emailCount} email(s), ${docCount} doc(s)`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  if (emailCount === 0 && docCount === 0) {
    console.log('\nNo samples collected. Run node collect.js again when you have some.\n');
    process.exit(0);
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    console.log();
    console.log('⚠️  Almost there! One more step:');
    console.log('   Set your Anthropic API key, then run the analyzer:');
    console.log();
    console.log('   export ANTHROPIC_API_KEY=sk-ant-...');
    console.log('   node analyze.js');
    console.log();
    process.exit(0);
  }

  console.log('\nRunning style analysis...\n');
  try {
    execSync('node analyze.js', { stdio: 'inherit' });
  } catch {
    console.error('\nAnalysis failed. Try running: node analyze.js');
    process.exit(1);
  }
}

collectSamples().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
