'use strict';

/**
 * write-like-steven setup script
 *
 * Fetches your last 50 sent emails + 10 recent Google Docs, runs them
 * through Claude to extract your writing style, and writes the result
 * to .claude/commands/write-like-steven.md as a Claude Code skill.
 *
 * Prerequisites:
 *   1. Create a Google Cloud project and enable Gmail API, Drive API, Docs API
 *   2. Create OAuth 2.0 credentials (Desktop app) and download as credentials.json
 *   3. Set ANTHROPIC_API_KEY in your environment
 *   4. Run: npm install && node setup.js
 */

const { google } = require('googleapis');
const Anthropic = require('@anthropic-ai/sdk');
const { Client: NotionClient } = require('@notionhq/client');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { exec } = require('child_process');

// ── Config ──────────────────────────────────────────────────────────────────

const CREDENTIALS_PATH = path.join(__dirname, 'credentials.json');
const TOKEN_PATH = path.join(__dirname, 'token.json');
const SKILL_DIR = path.join(__dirname, '.claude', 'commands');
const SKILL_PATH = path.join(SKILL_DIR, 'write-like-steven.md');

const OAUTH_PORT = 3000;
const OAUTH_REDIRECT = `http://localhost:${OAUTH_PORT}/oauth2callback`;

const SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/documents.readonly',
];

const EMAIL_LIMIT = 50;
const DOCS_LIMIT = 10;
const NOTION_PAGES_LIMIT = 20;
// Max chars to include from each source to stay within token budgets
const MAX_EMAIL_CHARS = 3000;
const MAX_DOC_CHARS = 5000;
const MAX_NOTION_CHARS = 5000;

// ── Helpers ──────────────────────────────────────────────────────────────────

function log(msg) {
  process.stdout.write(`\n${msg}\n`);
}

function step(msg) {
  process.stdout.write(`\n  → ${msg}`);
}

function die(msg) {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}

function openBrowser(url) {
  const platform = process.platform;
  const cmd = platform === 'darwin' ? 'open' : platform === 'win32' ? 'start ""' : 'xdg-open';
  exec(`${cmd} "${url}"`, () => {});
}

// ── Google OAuth ─────────────────────────────────────────────────────────────

function loadCredentials() {
  if (!fs.existsSync(CREDENTIALS_PATH)) {
    die(
      'credentials.json not found.\n\n' +
      'To set it up:\n' +
      '  1. Go to https://console.cloud.google.com/\n' +
      '  2. Create a project and enable Gmail API, Drive API, and Docs API\n' +
      '  3. Go to APIs & Services → Credentials → Create OAuth 2.0 Client ID\n' +
      '  4. Choose "Desktop app", download the JSON, save it as credentials.json\n' +
      '     in this directory, then run: node setup.js'
    );
  }
  return JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf-8'));
}

function buildOAuth2Client(credentials) {
  const { client_id, client_secret } = credentials.installed || credentials.web;
  return new google.auth.OAuth2(client_id, client_secret, OAUTH_REDIRECT);
}

async function authorize(credentials) {
  const oauth2Client = buildOAuth2Client(credentials);

  // Re-use a saved token if it exists
  if (fs.existsSync(TOKEN_PATH)) {
    const token = JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf-8'));
    oauth2Client.setCredentials(token);
    // Refresh if expired
    if (token.expiry_date && Date.now() > token.expiry_date - 60_000) {
      step('Refreshing expired OAuth token…');
      const { credentials: fresh } = await oauth2Client.refreshAccessToken();
      oauth2Client.setCredentials(fresh);
      fs.writeFileSync(TOKEN_PATH, JSON.stringify(fresh, null, 2));
    }
    return oauth2Client;
  }

  // First-time auth: start a local server to receive the callback
  return new Promise((resolve, reject) => {
    const authUrl = oauth2Client.generateAuthUrl({
      access_type: 'offline',
      scope: SCOPES,
    });

    const server = http.createServer(async (req, res) => {
      try {
        const qs = new URL(req.url, `http://localhost:${OAUTH_PORT}`).searchParams;
        const code = qs.get('code');
        if (!code) {
          res.end('Missing code parameter.');
          return;
        }
        res.end('<h2>Authorized! You can close this tab.</h2>');
        server.close();
        const { tokens } = await oauth2Client.getToken(code);
        oauth2Client.setCredentials(tokens);
        fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2));
        log('OAuth token saved to token.json');
        resolve(oauth2Client);
      } catch (err) {
        reject(err);
      }
    });

    server.listen(OAUTH_PORT, () => {
      log(`Opening browser for Google authorization…`);
      log(`If the browser doesn't open, visit:\n  ${authUrl}`);
      openBrowser(authUrl);
    });

    server.on('error', reject);
  });
}

// ── Gmail ─────────────────────────────────────────────────────────────────────

function base64Decode(data) {
  return Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf-8');
}

function stripHtml(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function extractBody(payload) {
  if (!payload) return '';

  // Inline body
  if (payload.body && payload.body.data) {
    const text = base64Decode(payload.body.data);
    return payload.mimeType === 'text/html' ? stripHtml(text) : text;
  }

  if (!payload.parts) return '';

  // Prefer text/plain; fall back to text/html
  let plain = '';
  let html = '';

  for (const part of payload.parts) {
    if (part.mimeType === 'text/plain' && part.body && part.body.data) {
      plain = base64Decode(part.body.data);
    } else if (part.mimeType === 'text/html' && part.body && part.body.data) {
      html = stripHtml(base64Decode(part.body.data));
    } else if (part.parts) {
      // Nested multipart (e.g. multipart/alternative inside multipart/mixed)
      const nested = extractBody(part);
      if (nested && !plain) plain = nested;
    }
  }

  return plain || html;
}

function getHeader(headers, name) {
  const h = (headers || []).find((h) => h.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : '';
}

async function fetchSentEmails(auth) {
  step(`Fetching last ${EMAIL_LIMIT} sent emails from Gmail…`);
  const gmail = google.gmail({ version: 'v1', auth });

  const listRes = await gmail.users.messages.list({
    userId: 'me',
    labelIds: ['SENT'],
    maxResults: EMAIL_LIMIT,
  });

  const messages = listRes.data.messages || [];
  if (messages.length === 0) {
    log('  No sent emails found.');
    return [];
  }

  const emails = [];
  for (const { id } of messages) {
    try {
      const msgRes = await gmail.users.messages.get({ userId: 'me', id, format: 'full' });
      const msg = msgRes.data;
      const headers = msg.payload.headers;
      const subject = getHeader(headers, 'subject');
      const to = getHeader(headers, 'to');
      const body = extractBody(msg.payload);

      if (!body.trim()) continue;

      emails.push({
        subject,
        to,
        body: body.slice(0, MAX_EMAIL_CHARS),
      });
    } catch {
      // Skip unreadable messages silently
    }
  }

  step(`Fetched ${emails.length} emails with content.`);
  return emails;
}

// ── Google Docs ───────────────────────────────────────────────────────────────

function extractDocText(document) {
  let text = '';

  const content = document.body && document.body.content;
  if (!content) return text;

  function visitElements(elements) {
    for (const el of elements) {
      if (el.paragraph) {
        for (const pe of el.paragraph.elements || []) {
          if (pe.textRun && pe.textRun.content) {
            text += pe.textRun.content;
          }
        }
      } else if (el.table) {
        for (const row of el.table.tableRows || []) {
          for (const cell of row.tableCells || []) {
            visitElements(cell.content || []);
          }
        }
      } else if (el.sectionBreak || el.tableOfContents) {
        // skip
      }
    }
  }

  visitElements(content);
  return text;
}

async function fetchRecentDocs(auth) {
  step(`Fetching ${DOCS_LIMIT} most recent Google Docs…`);
  const drive = google.drive({ version: 'v3', auth });
  const docsApi = google.docs({ version: 'v1', auth });

  const listRes = await drive.files.list({
    q: "mimeType='application/vnd.google-apps.document' and trashed=false",
    orderBy: 'modifiedTime desc',
    pageSize: DOCS_LIMIT,
    fields: 'files(id, name, modifiedTime)',
  });

  const files = listRes.data.files || [];
  if (files.length === 0) {
    log('  No Google Docs found.');
    return [];
  }

  const docs = [];
  for (const file of files) {
    try {
      const docRes = await docsApi.documents.get({ documentId: file.id });
      const text = extractDocText(docRes.data);

      if (!text.trim()) continue;

      docs.push({
        title: file.name,
        modifiedTime: file.modifiedTime,
        text: text.slice(0, MAX_DOC_CHARS),
      });
    } catch {
      // Skip inaccessible docs silently
    }
  }

  step(`Fetched ${docs.length} docs with content.`);
  return docs;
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

// ── Style Analysis ────────────────────────────────────────────────────────────

function buildSamplesBlock(emails, docs, notionPages = []) {
  const parts = [];

  if (emails.length > 0) {
    parts.push('=== SENT EMAILS ===\n');
    emails.forEach((e, i) => {
      parts.push(
        `--- Email ${i + 1} ---\nSubject: ${e.subject}\nTo: ${e.to}\n\n${e.body}\n`
      );
    });
  }

  if (docs.length > 0) {
    parts.push('\n=== GOOGLE DOCS ===\n');
    docs.forEach((d, i) => {
      parts.push(`--- Doc ${i + 1}: ${d.title} ---\n\n${d.text}\n`);
    });
  }

  if (notionPages.length > 0) {
    parts.push('\n=== NOTION PAGES ===\n');
    notionPages.forEach((p, i) => {
      parts.push(`--- Page ${i + 1}: ${p.title} ---\n\n${p.text}\n`);
    });
  }

  return parts.join('\n');
}

async function analyzeStyle(emails, docs, notionPages = []) {
  step('Sending samples to Claude for style analysis (this may take a minute)…');

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    die(
      'ANTHROPIC_API_KEY is not set.\n' +
      'Export it before running: export ANTHROPIC_API_KEY=sk-ant-...'
    );
  }

  const client = new Anthropic({ apiKey });
  const samplesBlock = buildSamplesBlock(emails, docs, notionPages);

  const sources = [
    emails.length > 0 ? 'sent emails' : null,
    docs.length > 0 ? 'Google Docs' : null,
    notionPages.length > 0 ? 'Notion pages' : null,
  ].filter(Boolean).join(', ');

  const systemPrompt = `You are an expert writing analyst and ghostwriter. Your task is to analyze writing samples and produce a highly detailed, actionable style guide that enables someone else to write in that exact voice. Be specific, concrete, and exhaustive. Do not generalize — find the real patterns.`;

  const userPrompt = `Analyze the following writing samples from a person named Steven. These are from his ${sources}.

<writing_samples>
${samplesBlock}
</writing_samples>

Produce a comprehensive writing style profile structured exactly as follows. Use markdown formatting throughout.

## Voice & Tone
Describe Steven's overall communication personality in 3-5 sentences. Is he warm or businesslike? Formal or casual? Confident or hedging? Blunt or diplomatic?

## Sentence Structure
- Average sentence length (short/medium/long)
- Sentence complexity patterns (simple, compound, complex)
- Use of fragments, run-ons, or unconventional structures
- How he varies rhythm — does he mix short punchy sentences with longer ones?

## Vocabulary & Word Choice
- Vocabulary level (everyday words vs. technical/sophisticated)
- Industry or domain-specific terms he uses
- Words or phrases he reaches for repeatedly
- Words or expressions he avoids

## Signature Phrases & Verbal Tics
List 8–15 actual phrases, expressions, or verbal habits found in the samples. Include the exact phrasing where possible.

## Punctuation & Formatting Patterns
- Use of em dashes, ellipses, semicolons, parentheses
- Exclamation marks (frequency and context)
- Bullet points vs. prose preference
- Paragraph length tendencies
- Use of bold, italics, or other emphasis

## Email-Specific Patterns
- Typical greeting styles (formal/informal, specific openers)
- Sign-off patterns
- Subject line style (if discernible)
- How he opens the body of an email
- How he closes before the sign-off
- How he delivers bad news, makes requests, or follows up

## Structural Patterns
- How he organizes information
- Use of lists, headers, or prose paragraphs
- How he transitions between ideas
- Does he use TL;DR, context-first, or bottom-line-up-front?

## What Makes Steven Sound Like Steven
3–5 distinctive quirks or hallmarks that would immediately mark a piece of writing as his. These are the non-negotiables.

## 10 Example Sentences
Write 10 original sentences (not copied from the samples) that authentically demonstrate Steven's voice. Cover a range of contexts: agreeing with someone, declining a request, sharing an idea, following up, expressing enthusiasm.

## Usage Rules for Claude
Provide 8–12 concrete dos and don'ts in imperative form that Claude should follow when writing in Steven's voice. Example format:
- DO: Start emails with [pattern]
- DON'T: Use words like [example] — Steven doesn't write that way
- DO: Keep paragraphs to [length]`;

  const stream = await client.messages.stream({
    model: 'claude-opus-4-6',
    max_tokens: 8000,
    thinking: { type: 'adaptive' },
    system: systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
  });

  process.stdout.write('\n  Streaming analysis');
  let dotCount = 0;
  const dotInterval = setInterval(() => {
    if (dotCount++ < 60) process.stdout.write('.');
  }, 1000);

  const finalMessage = await stream.finalMessage();
  clearInterval(dotInterval);
  process.stdout.write(' done.\n');

  // Extract the text content (skip thinking blocks)
  const textBlock = finalMessage.content.find((b) => b.type === 'text');
  if (!textBlock) die('Claude returned no text content.');

  return textBlock.text;
}

// ── Skill File Generation ─────────────────────────────────────────────────────

function writeSkillFile(styleAnalysis, emailCount, docCount, notionCount = 0) {
  fs.mkdirSync(SKILL_DIR, { recursive: true });

  const timestamp = new Date().toISOString().slice(0, 10);
  const sources = [
    emailCount > 0 ? `${emailCount} sent emails` : null,
    docCount > 0 ? `${docCount} Google Docs` : null,
    notionCount > 0 ? `${notionCount} Notion pages` : null,
  ].filter(Boolean).join(', ');

  const content = `# Write Like Steven

Use this command to draft any content in Steven's authentic writing voice.

**How to use:** \`/write-like-steven [what you want written]\`

**Examples:**
- \`/write-like-steven an email to the team announcing a project delay\`
- \`/write-like-steven a LinkedIn post about a recent win\`
- \`/write-like-steven a follow-up email to a prospect who went quiet\`
- \`/write-like-steven a Slack message declining a meeting request\`

---

*Style profile generated on ${timestamp} from ${sources}.*

---

## Your Task

When this command is invoked, write the requested content in Steven's voice, following his style profile below precisely. After producing the draft, offer one specific refinement suggestion based on the style guide.

---

${styleAnalysis}

---

## Final Checklist Before Outputting

Before presenting the draft, silently verify:
- [ ] Tone matches the Voice & Tone section
- [ ] Sentence lengths follow his patterns
- [ ] At least one Signature Phrase is naturally incorporated (if appropriate)
- [ ] Punctuation style matches his patterns
- [ ] Structure follows his organizational preferences
- [ ] None of the DON'T rules are violated

Output the draft, then in one sentence note which element of his style you were most deliberate about capturing.
`;

  fs.writeFileSync(SKILL_PATH, content, 'utf-8');
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  log('╔══════════════════════════════════════╗');
  log('║   Write Like Steven — Setup Script   ║');
  log('╚══════════════════════════════════════╝');

  // 1. Load credentials
  step('Loading Google OAuth credentials…');
  const credentials = loadCredentials();

  // 2. Authorize
  log('\nAuthorizing with Google…');
  const auth = await authorize(credentials);
  log('  ✓ Authorized');

  // 3. Fetch writing samples
  log('\nFetching your writing samples…');
  const notionToken = process.env.NOTION_TOKEN;

  const [emails, docs, notionPages] = await Promise.all([
    fetchSentEmails(auth),
    fetchRecentDocs(auth),
    notionToken ? fetchNotionPages(notionToken) : Promise.resolve([]),
  ]);

  if (emails.length === 0 && docs.length === 0 && notionPages.length === 0) {
    die('No writing samples found. Make sure your Google account has sent emails or Docs, or set NOTION_TOKEN.');
  }

  const summary = [
    `${emails.length} emails`,
    `${docs.length} docs`,
    ...(notionToken ? [`${notionPages.length} Notion pages`] : []),
  ].join('  |  ');
  log(`\n  ✓ ${summary} collected`);

  // 4. Analyze style
  log('\nAnalyzing writing style with Claude…');
  const styleAnalysis = await analyzeStyle(emails, docs, notionPages);

  // 5. Write skill file
  log('\nWriting Claude Code skill file…');
  writeSkillFile(styleAnalysis, emails.length, docs.length, notionPages.length);

  log(`\n✅ Done! Your skill is ready at:\n   ${SKILL_PATH}`);
  log('Invoke it in Claude Code with: /write-like-steven [what to write]\n');
}

main().catch((err) => {
  console.error('\n✗ Setup failed:', err.message || err);
  process.exit(1);
});
