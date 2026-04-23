'use strict';

/**
 * plan.js — interactive daily schedule planner
 *
 * Run: node plan.js
 * Answer a few questions about your day, and Claude will write a prioritized
 * daily plan in Steven's voice using the style profile from write-like-steven.md.
 *
 * Usage:
 *   ANTHROPIC_API_KEY=sk-ant-... node plan.js
 */

const readline = require('readline');
const fs = require('fs');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk');

const STYLE_PROFILE_PATH = path.join(__dirname, '.claude', 'commands', 'write-like-steven.md');
const PLANS_DIR = path.join(__dirname, 'plans');

// ── Helpers ──────────────────────────────────────────────────────────────────

function log(msg)  { process.stdout.write(`\n${msg}\n`); }
function step(msg) { process.stdout.write(`\n  → ${msg}`); }
function die(msg)  { console.error(`\n✗ ${msg}\n`); process.exit(1); }

function loadStyleProfile() {
  if (!fs.existsSync(STYLE_PROFILE_PATH)) return null;
  const raw = fs.readFileSync(STYLE_PROFILE_PATH, 'utf-8');
  // Strip the top-level command instructions — just keep the style analysis sections
  const match = raw.match(/## Voice & Tone[\s\S]*/);
  return match ? match[0] : null;
}

function today() {
  return new Date().toLocaleDateString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });
}

// ── Input Collection ──────────────────────────────────────────────────────────

async function collectInput() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask  = (q)   => new Promise(res => rl.question(q, res));
  const askM = (q)   => collectMultiLine(rl, q);

  console.clear();
  log('╔═══════════════════════════════════════════════╗');
  log('║   Daily Schedule Planner — Plan Like Steven   ║');
  log('╚═══════════════════════════════════════════════╝');
  log(`Today: ${today()}`);

  log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  log('Answer a few quick questions about your day.');
  log('Press Enter to skip any question.\n');

  const topPriority = await ask('What is the single most important thing to accomplish today?\n> ');
  console.log();

  const meetings = await ask('Any meetings or fixed commitments? (e.g. "10am standup, 2pm client call")\n> ');
  console.log();

  const tasks = await askM('List your tasks for today (one per line, then type DONE):\n');
  console.log();

  const energy = await ask('How is your energy level? (high / medium / low / any notes)\n> ');
  console.log();

  const blockers = await ask('Any blockers or concerns on your radar?\n> ');
  console.log();

  const extras = await ask('Anything else to factor in? (optional)\n> ');
  console.log();

  rl.close();

  return { topPriority, meetings, tasks, energy, blockers, extras };
}

async function collectMultiLine(rl, prompt) {
  process.stdout.write(prompt);
  const lines = [];
  return new Promise(resolve => {
    rl.on('line', function handler(line) {
      if (line.trim().toUpperCase() === 'DONE' || line.trim() === '') {
        if (lines.length > 0 || line.trim().toUpperCase() === 'DONE') {
          rl.removeListener('line', handler);
          resolve(lines.join('\n'));
        }
      } else {
        lines.push(line);
        process.stdout.write('  ');
      }
    });
  });
}

// ── Claude ────────────────────────────────────────────────────────────────────

function buildPrompt(input, styleProfile) {
  const styleSection = styleProfile
    ? `\nHere is Steven's writing style profile. Write the plan in his voice:\n\n${styleProfile}\n`
    : '\nWrite the plan in a clear, direct, personal voice as if Steven wrote it himself.\n';

  const dayInfo = [
    input.topPriority && `Top priority: ${input.topPriority}`,
    input.meetings    && `Fixed commitments: ${input.meetings}`,
    input.tasks       && `Tasks:\n${input.tasks}`,
    input.energy      && `Energy level: ${input.energy}`,
    input.blockers    && `Blockers/concerns: ${input.blockers}`,
    input.extras      && `Additional context: ${input.extras}`,
  ].filter(Boolean).join('\n\n');

  return `Today is ${today()}.
${styleSection}
Here is what Steven has going on today:

${dayInfo}

Write Steven a practical, motivating daily plan. Structure it as:

1. **The One Thing** — restate his top priority in a single, punchy sentence that captures why it matters.

2. **Schedule** — a time-blocked outline of the day. Where he gave specific times, use them. Fill in reasonable blocks for the remaining tasks around his energy level (put deep work when energy is highest). Keep each block to one line.

3. **Task Stack** — a ranked list of his tasks in order of impact. Mark the top item with ★.

4. **Watch Out For** — one or two honest sentences about blockers or traps he named, and a quick mitigation.

5. **End-of-Day Win Condition** — one sentence: what would make today a success?

Write this as a personal note from Steven to himself — not a template, not a report. It should sound like him.`;
}

async function generatePlan(input, styleProfile) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    die('ANTHROPIC_API_KEY is not set.\nExport it first: export ANTHROPIC_API_KEY=sk-ant-...');
  }

  const client = new Anthropic({ apiKey });

  step('Sending to Claude…');
  process.stdout.write('\n\n');

  const stream = await client.messages.stream({
    model: 'claude-opus-4-6',
    max_tokens: 2000,
    thinking: { type: 'adaptive' },
    messages: [{
      role: 'user',
      content: buildPrompt(input, styleProfile),
    }],
  });

  let planText = '';
  for await (const event of stream) {
    if (
      event.type === 'content_block_delta' &&
      event.delta.type === 'text_delta'
    ) {
      process.stdout.write(event.delta.text);
      planText += event.delta.text;
    }
  }

  process.stdout.write('\n');
  return planText;
}

// ── Save ──────────────────────────────────────────────────────────────────────

function savePlan(planText) {
  fs.mkdirSync(PLANS_DIR, { recursive: true });
  const dateStr = new Date().toISOString().slice(0, 10);
  const filename = path.join(PLANS_DIR, `${dateStr}.md`);

  const header = `# Daily Plan — ${today()}\n\n`;
  fs.writeFileSync(filename, header + planText + '\n', 'utf-8');
  return filename;
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const input = await collectInput();

  const hasContent = Object.values(input).some(v => v && v.trim());
  if (!hasContent) {
    log('\nNo input provided — nothing to plan. Run node plan.js and fill in at least one field.\n');
    process.exit(0);
  }

  const styleProfile = loadStyleProfile();
  if (styleProfile) {
    step('Style profile loaded from write-like-steven.md');
  } else {
    step('No style profile found — writing in a generic voice. Run node analyze.js first for Steven\'s voice.');
  }

  log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  log('YOUR PLAN FOR TODAY');
  log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  const planText = await generatePlan(input, styleProfile);

  const saved = savePlan(planText);

  log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  log(`✅ Plan saved to: ${saved}`);
  log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
}

main().catch(err => {
  console.error('\n✗ Failed:', err.message || err);
  process.exit(1);
});
