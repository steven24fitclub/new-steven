# Write Like Steven

> **This is a placeholder.** Run `node setup.js` to generate your personalized style profile.

## Setup Instructions

1. Install dependencies:
   ```
   npm install
   ```

2. Place your `credentials.json` (Google OAuth Desktop app credentials) in this directory.

3. Set your Anthropic API key:
   ```
   export ANTHROPIC_API_KEY=sk-ant-...
   ```

4. Run the setup script:
   ```
   node setup.js
   ```

The script will open your browser for Google authorization, then fetch your last 50 sent emails and 10 recent Google Docs, analyze your writing style with Claude, and replace this file with your personalized skill.

After setup, invoke with: `/write-like-steven [what to write]`
