'use strict';

/**
 * test-html-email.js
 *
 * Sends a test HTML meeting confirmation email (with signature) to a test
 * address so you can verify the layout before updating the routine.
 *
 * Prerequisites: credentials.json + token.json must exist (run node setup.js first)
 * Run: node test-html-email.js
 */

const { google } = require('googleapis');
const fs = require('fs');
const path = require('path');

const CREDENTIALS_PATH = path.join(__dirname, 'credentials.json');
const TOKEN_PATH = path.join(__dirname, 'token.json');

const TEST_TO      = 'kazzvirtudez@gmail.com';
const TEST_SUBJECT = 'Test – Meeting Confirmation Email Format';

// ── Signature config — fill in your real URLs before going live ──────────────

const CONTACT_CARD_IMAGE_URL = 'https://i.imgur.com/mREmnHa.jpg';
const BANNER_GIF_URL         = 'https://i.imgur.com/SWH25v9.gif';
const BOOKING_LINK_URL       = 'https://calendar.app.google/MqLVUwzwV6KnS4rz7';

// ── HTML builder ─────────────────────────────────────────────────────────────

function buildHtmlBody({ firstName, eventTitle, time }) {
  return `<div style="font-family: Arial, sans-serif; font-size: 14px; color: #333333; line-height: 1.6;">
  <p>Hi ${firstName},</p>
  <p>Just wanted to quickly double check that we are still good for <strong>${eventTitle}</strong> tomorrow at ${time} Sydney time?</p>
  <p>Let me know if that still works on your end.</p>
  <p>Best,<br>Steven</p>
</div>

<br><br>

<div style="font-family: Arial, sans-serif; line-height: 1.5; max-width: 480px; width: 100%;">

  <!-- Contact Info Card -->
  <div style="margin-bottom: 16px; width: 100%;">
    <img src="${CONTACT_CARD_IMAGE_URL}" alt="Steven Nhan - Nutrition Coach" width="450" style="display: block; max-width: 100%; height: auto; border: 0;">
  </div>

  <!-- Promotional Banner GIF -->
  <div style="margin-top: 16px; width: 100%;">
    <a href="https://24fitclub.com.au" style="text-decoration: none; display: block;">
      <img src="${BANNER_GIF_URL}" alt="The Ultimate Health Project Banner" width="480" style="display: block; max-width: 100%; height: auto; border: 0;">
    </a>
  </div>

  <!-- Booking Link (below the banner) -->
  <div style="font-size: 15px; margin-top: 16px; margin-bottom: 25px;">
    📅 <a href="${BOOKING_LINK_URL}" style="color: #0066cc; text-decoration: underline; font-weight: bold;">Book a call with Steven</a>
  </div>

  <hr style="border: 0; border-top: 1px solid #eeeeee; margin: 20px 0;">

  <!-- Legal Disclaimer -->
  <div style="font-size: 10px; color: #999999; line-height: 1.4; text-align: justify;">
    DISCLAIMER: Contents of this e-mail are without prejudice and subject to contract. Please note that any views or opinions presented in this email are solely those of the email sender and do not necessarily represent those of 24 Fit Club unless otherwise it has been utterly expressed. This email is confidential and may contain blessed information and trademark content. The email sender and/or 24 Fit Club shall not be held accountable for any changes created to this email other than those created by the email sender. If you have received this email in error, please advise us instantly by sending us back an e-mail reply and/or delete this e-mail. It is the liability of the e-mail recipient to check this email and any attachments for the presence of viruses, malware or trojans. The company accepts no liability for any damage caused by any virus transmitted by this email.
  </div>

</div>`;
}

// ── MIME builder (multipart/alternative so plain-text clients still work) ────

function buildMimeMessage({ from, to, subject, htmlBody }) {
  const boundary = `boundary_${Date.now()}`;
  const plainText =
    'This email requires an HTML-capable email client to display correctly.\r\n' +
    'Please view it in Gmail, Outlook, or Apple Mail.';

  const mime = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: quoted-printable`,
    '',
    plainText,
    '',
    `--${boundary}`,
    `Content-Type: text/html; charset=UTF-8`,
    `Content-Transfer-Encoding: quoted-printable`,
    '',
    htmlBody,
    '',
    `--${boundary}--`,
  ].join('\r\n');

  return Buffer.from(mime).toString('base64url');
}

// ── OAuth helper ─────────────────────────────────────────────────────────────

function getAuth() {
  if (!fs.existsSync(CREDENTIALS_PATH)) {
    console.error('✗ credentials.json not found. Run node setup.js first.');
    process.exit(1);
  }
  if (!fs.existsSync(TOKEN_PATH)) {
    console.error('✗ token.json not found. Run node setup.js first to authorize.');
    process.exit(1);
  }

  const credentials = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf-8'));
  const { client_id, client_secret } = credentials.installed || credentials.web;
  const oauth2Client = new google.auth.OAuth2(client_id, client_secret);
  oauth2Client.setCredentials(JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf-8')));
  return oauth2Client;
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log(`Sending test HTML email to ${TEST_TO}...\n`);

  const auth  = getAuth();
  const gmail = google.gmail({ version: 'v1', auth });

  const profile   = await gmail.users.getProfile({ userId: 'me' });
  const fromEmail = profile.data.emailAddress;
  console.log(`Sending from: ${fromEmail}`);

  const htmlBody = buildHtmlBody({
    firstName:  'Kazz',
    eventTitle: 'Strategy Call',
    time:       '9:00 AM',
  });

  const raw = buildMimeMessage({
    from:    fromEmail,
    to:      TEST_TO,
    subject: TEST_SUBJECT,
    htmlBody,
  });

  const result = await gmail.users.messages.send({
    userId:      'me',
    requestBody: { raw },
  });

  console.log('✅ Test email sent!');
  console.log(`   Message ID: ${result.data.id}`);
  console.log(`\nCheck ${TEST_TO} to review the layout.`);

  if (
    CONTACT_CARD_IMAGE_URL === 'YOUR_CONTACT_CARD_IMAGE_URL' ||
    BANNER_GIF_URL         === 'YOUR_BANNER_GIF_URL'         ||
    BOOKING_LINK_URL       === 'YOUR_BOOKING_LINK_URL'
  ) {
    console.log('\n⚠️  Placeholder URLs detected — update these at the top of test-html-email.js:');
    console.log('   CONTACT_CARD_IMAGE_URL  → your contact card image link');
    console.log('   BANNER_GIF_URL          → your animated banner GIF link');
    console.log('   BOOKING_LINK_URL        → your booking/calendar link');
  }
}

main().catch(err => {
  console.error('✗ Failed:', err.message || err);
  process.exit(1);
});
