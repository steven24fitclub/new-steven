'use strict';

/**
 * analyze.js — no Google OAuth needed
 *
 * Reads every .txt file from samples/emails/ and samples/docs/,
 * sends them to Claude for writing style analysis, and writes the
 * result to .claude/commands/write-like-steven.md.
 *
 * Usage:
 *   ANTHROPIC_API_KEY=sk-ant-... node analyze.js
 */

const Anthropic = require('@anthropic-ai/sdk');
const { Client: NotionClient } = require('@notionhq/client');
const fs = require('fs');
const path = require('path');

const SAMPLES_DIR = path.join(__dirname, 'samples');
const EMAILS_DIR  = path.join(SAMPLES_DIR, 'emails');
const DOCS_DIR    = path.join(SAMPLES_DIR, 'docs');
const SKILL_DIR   = path.join(__dirname, '.claude', 'commands');
const SKILL_PATH  = path.join(SKILL_DIR, 'write-like-steven.md');

const MAX_CHARS_PER_FILE = 4000;
const NOTION_PAGES_LIMIT = 20;
const MAX_NOTION_CHARS = 5000;

// ── Helpers ──────────────────────────────────────────────────────────────────

function step(msg) { process.stdout.write(`\n  → ${msg}`); }
function log(msg)  { process.stdout.write(`\n${msg}\n`); }
function die(msg)  { console.error(`\n✗ ${msg}\n`); process.exit(1); }

function readSamples(dir, label) {
  if (!fs.existsSync(dir)) return [];

  const files = fs.readdirSync(dir)
    .filter(f => f.endsWith('.txt') && f !== 'README.txt')
    .sort();

  const samples = [];
  for (const file of files) {
    const content = fs.readFileSync(path.join(dir, file), 'utf-8').trim();
    if (content) {
      samples.push({ label: `${label} — ${file}`, content: content.slice(0, MAX_CHARS_PER_FILE) });
    }
  }
  return samples;
}

// ── Notion ────────────────────────────────────────────────────────────────────

function extractRichText(richText) {
  return (richText || []).map((t) => t.plain_text).join('');
}

function extractBlockText(block) {
  const type = block.type;
  const data = block[type];
  if (!data || !data.rich_text) return '';
  return extractRichText(data.rich_text);
}

async function fetchNotionPageContent(notion, pageId) {
  try {
    const res = await notion.blocks.children.list({ block_id: pageId, page_size: 100 });
    return res.results.map(extractBlockText).filter(Boolean).join('\n');
  } catch {
    return '';
  }
}

async function fetchNotionPages(notionToken) {
  step(`Fetching up to ${NOTION_PAGES_LIMIT} recent Notion pages…`);
  const notion = new NotionClient({ auth: notionToken });

  let results;
  try {
    const res = await notion.search({
      filter: { property: 'object', value: 'page' },
      sort: { direction: 'descending', timestamp: 'last_edited_time' },
      page_size: NOTION_PAGES_LIMIT,
    });
    results = res.results;
  } catch (err) {
    log(`  Warning: Could not fetch Notion pages: ${err.message}`);
    return [];
  }

  const pages = [];
  for (const page of results) {
    let title = 'Untitled';
    const props = page.properties || {};
    const titleProp = props.title || props.Name;
    if (titleProp && titleProp.title) {
      title = extractRichText(titleProp.title) || 'Untitled';
    }

    const text = await fetchNotionPageContent(notion, page.id);
    if (!text.trim()) continue;

    pages.push({ title, text: text.slice(0, MAX_NOTION_CHARS) });
  }

  step(`Fetched ${pages.length} Notion pages with content.`);
  return pages;
}

function buildPrompt(emailSamples, docSamples, notionSamples = []) {
  const parts = [];

  if (emailSamples.length > 0) {
    parts.push('=== SENT EMAILS ===\n');
    emailSamples.forEach((s, i) => {
      parts.push(`--- Email ${i + 1} (${s.label}) ---\n${s.content}\n`);
    });
  }

  if (docSamples.length > 0) {
    parts.push('\n=== DOCUMENTS ===\n');
    docSamples.forEach((s, i) => {
      parts.push(`--- Doc ${i + 1} (${s.label}) ---\n${s.content}\n`);
    });
  }

  if (notionSamples.length > 0) {
    parts.push('\n=== NOTION PAGES ===\n');
    notionSamples.forEach((s, i) => {
      parts.push(`--- Page ${i + 1}: ${s.title} ---\n${s.text}\n`);
    });
  }

  return parts.join('\n');
}

// ── Analysis ──────────────────────────────────────────────────────────────────

async function analyzeStyle(emailSamples, docSamples, notionSamples = []) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) die('ANTHROPIC_API_KEY is not set.\nExport it first: export ANTHROPIC_API_KEY=sk-ant-...');

  const client   = new Anthropic({ apiKey });
  const samples  = buildPrompt(emailSamples, docSamples, notionSamples);
  const total    = emailSamples.length + docSamples.length + notionSamples.length;

  step(`Sending ${total} samples to Claude Opus 4.6 for analysis…`);

  const stream = await client.messages.stream({
    model: 'claude-opus-4-6',
    max_tokens: 8000,
    thinking: { type: 'adaptive' },
    system: `You are an expert writing analyst and ghostwriter. Analyze writing samples and produce a highly detailed, actionable style guide that enables someone else to write in that exact voice. Be specific and concrete — find the real patterns, not generalities.`,
    messages: [{
      role: 'user',
      content: `Analyze these writing samples from a person named Steven and produce his complete writing style profile.

<writing_samples>
${samples}
</writing_samples>

Structure your response EXACTLY as follows using markdown:

## Voice & Tone
Describe Steven's overall communication personality in 3–5 sentences. Is he warm or businesslike? Formal or casual? Confident or hedging? Blunt or diplomatic?

## Sentence Structure
- Average sentence length (short/medium/long)
- Sentence complexity patterns (simple, compound, complex)
- Use of fragments, run-ons, or unconventional structures
- How he varies rhythm — does he mix short punchy sentences with longer ones?

## Vocabulary & Word Choice
- Vocabulary level (everyday vs. sophisticated)
- Industry or domain-specific terms he uses
- Words or phrases he reaches for repeatedly
- Words or expressions he avoids

## Signature Phrases & Verbal Tics
List 8–15 actual phrases, expressions, or verbal habits found in the samples. Exact phrasing where possible.

## Punctuation & Formatting Patterns
- Use of em dashes, ellipses, semicolons, parentheses
- Exclamation marks (frequency and context)
- Bullet points vs. prose preference
- Paragraph length tendencies

## Email-Specific Patterns
- Typical greeting styles
- Sign-off patterns
- How he opens the body of an email
- How he closes before the sign-off
- How he delivers bad news, makes requests, or follows up

## Structural Patterns
- How he organizes information
- Use of lists, headers, or prose
- How he transitions between ideas
- Does he lead with context or bottom line?

## What Makes Steven Sound Like Steven
3–5 distinctive quirks that would immediately mark a piece as his. These are non-negotiable.

## 10 Example Sentences
Write 10 original sentences (not copied from samples) that authentically demonstrate his voice across different contexts: agreeing, declining, sharing an idea, following up, expressing enthusiasm.

## Usage Rules for Claude
Provide 10–14 concrete dos and don'ts in imperative form:
- DO: [specific instruction]
- DON'T: [specific instruction]`,
    }],
  });

  process.stdout.write('\n  Analyzing');
  const dotInterval = setInterval(() => process.stdout.write('.'), 1500);

  const final = await stream.finalMessage();
  clearInterval(dotInterval);
  process.stdout.write(' done.\n');

  const text = final.content.find(b => b.type === 'text');
  if (!text) die('Claude returned no text. Please try again.');
  return text.text;
}

// ── Skill Writer ──────────────────────────────────────────────────────────────

function writeSkill(analysis, emailCount, docCount, notionCount = 0) {
  fs.mkdirSync(SKILL_DIR, { recursive: true });

  const date = new Date().toISOString().slice(0, 10);
  const sources = [
    emailCount > 0 ? `${emailCount} email${emailCount !== 1 ? 's' : ''}` : null,
    docCount > 0 ? `${docCount} document${docCount !== 1 ? 's' : ''}` : null,
    notionCount > 0 ? `${notionCount} Notion page${notionCount !== 1 ? 's' : ''}` : null,
  ].filter(Boolean).join(', ');

  const skill = `# Write Like Steven

Use this command to draft any content in Steven's authentic writing voice.

**How to use:** \`/write-like-steven [what you want written]\`

**Examples:**
- \`/write-like-steven an email to the team announcing a project delay\`
- \`/write-like-steven a LinkedIn post about a recent win\`
- \`/write-like-steven a follow-up email to a prospect who went quiet\`
- \`/write-like-steven a Slack message declining a meeting request\`
- \`/write-like-steven a performance review for a direct report\`

---

*Style profile generated ${date} from ${sources}.*

---

## Your Task

Write the requested content in Steven's voice, following the style profile below precisely. After the draft, add one sentence noting the most deliberate stylistic choice you made.

---

${analysis}

---

## Final Checklist (apply silently before outputting)

- Tone matches the Voice & Tone section
- Sentence rhythm follows his patterns
- At least one Signature Phrase incorporated naturally (where appropriate)
- Punctuation matches his style
- Structure follows his organizational preferences
- All DON'T rules respected
`;

  fs.writeFileSync(SKILL_PATH, skill, 'utf-8');
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  log('╔══════════════════════════════════════╗');
  log('║   Write Like Steven — Analyzer       ║');
  log('╚══════════════════════════════════════╝');

  step('Reading writing samples…');
  const emailSamples = readSamples(EMAILS_DIR, 'email');
  const docSamples   = readSamples(DOCS_DIR,   'doc');
  const notionToken  = process.env.NOTION_TOKEN;
  const notionSamples = notionToken ? await fetchNotionPages(notionToken) : [];

  if (emailSamples.length === 0 && docSamples.length === 0 && notionSamples.length === 0) {
    die(
      'No samples found.\n\n' +
      'Add your writing as .txt files:\n' +
      '  samples/emails/   ← paste email bodies\n' +
      '  samples/docs/     ← export Google Docs as .txt\n\n' +
      'Or set NOTION_TOKEN to fetch pages from Notion.\n\n' +
      'Then run: node analyze.js'
    );
  }

  const summary = [
    `${emailSamples.length} email(s)`,
    `${docSamples.length} doc(s)`,
    ...(notionToken ? [`${notionSamples.length} Notion page(s)`] : []),
  ].join('  |  ');
  log(`  ✓ ${summary}`);

  const analysis = await analyzeStyle(emailSamples, docSamples, notionSamples);

  step('Writing skill file…');
  writeSkill(analysis, emailSamples.length, docSamples.length, notionSamples.length);

  log(`\n✅ Done!\n`);
  log(`   Skill written to: .claude/commands/write-like-steven.md`);
  log(`   Use it in Claude Code with: /write-like-steven [what to write]\n`);
}

main().catch(err => {
  console.error('\n✗ Failed:', err.message || err);
  process.exit(1);
});
