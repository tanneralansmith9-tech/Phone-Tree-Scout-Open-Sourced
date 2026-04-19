# Contributing to Phone Tree Scout

## Running locally

### Prerequisites

- Node.js 20+
- PostgreSQL (local or remote)
- [ngrok](https://ngrok.com) to expose your local server to Twilio webhooks

### Steps

1. Clone the repo and install dependencies:

```bash
git clone https://github.com/your-org/phone-tree-scout.git
cd phone-tree-scout
npm install
```

2. Copy `.env.example` to `.env` and fill in your values.

3. Start ngrok and set `BASE_URL`:

```bash
ngrok http 3000
# copy the https URL into BASE_URL in .env
```

4. Start the server:

```bash
npm start
```

The server creates all database tables on first boot. Hit `GET /health` to confirm it's running.

---

## CRM Adapter Contract

Phone Tree Scout routes all CRM interactions through a provider adapter loaded at startup. To add a new CRM (Salesforce, Zoho, Pipedrive, etc.), create a file at `src/services/crm/<provider>.js` that exports the five functions below, then register it in `src/services/crm/index.js`.

### Required exports

```js
// src/services/crm/<provider>.js

/**
 * getCompany(id)
 * Fetch a company/account record by its CRM ID.
 *
 * @param {string} id — CRM record ID
 * @returns {object} — at minimum: { id, properties: { name, phone, ... } }
 */
async function getCompany(id) {}

/**
 * findExistingScoutNote(companyId)
 * Check whether a fresh Phone Tree Scout note already exists for this company.
 * "Fresh" means created within the last 90 days.
 *
 * @param {string} companyId
 * @returns {object|null} — the existing note record, or null if none / stale
 */
async function findExistingScoutNote(companyId) {}

/**
 * archiveNote(noteId)
 * Soft-delete (archive) an existing note so it no longer appears in the feed.
 *
 * @param {string} noteId
 * @returns {void}
 */
async function archiveNote(noteId) {}

/**
 * updateCompanyProperty(id, key, value)
 * Set a single property on a company record.
 * Used to stamp `last_phone_tree_mapping` after each call.
 *
 * @param {string} id — CRM record ID
 * @param {string} key — property/field name
 * @param {string} value — new value
 * @returns {void}
 */
async function updateCompanyProperty(id, key, value) {}

/**
 * logCallNote({ companyId, companyName, toNumber, structuredNote, rawTranscript, duration, callSid })
 * Main post-call function. Archives any existing fresh Scout note, creates a new
 * structured note with the AI output, and stamps last_phone_tree_mapping.
 *
 * @param {string} companyId
 * @param {string} companyName
 * @param {string} toNumber — E.164 number that was dialed
 * @param {string} structuredNote — AI-generated phone tree map (plain text)
 * @param {string} rawTranscript — full speech transcript from the call
 * @param {string} duration — call duration in seconds (from Twilio)
 * @param {string} callSid — Twilio Call SID for reference
 * @returns {object} — the created note record
 */
async function logCallNote({ companyId, companyName, toNumber, structuredNote, rawTranscript, duration, callSid }) {}

module.exports = { getCompany, findExistingScoutNote, archiveNote, updateCompanyProperty, logCallNote };
```

### Registering your adapter

Add your provider to the adapters map in `src/services/crm/index.js`:

```js
const adapters = {
  hubspot: require('./hubspot'),
  salesforce: require('./salesforce'), // add your adapter here
};
```

Users select the adapter by setting `CRM_PROVIDER=salesforce` in their `.env`.

### Template stub

Copy `src/services/crm/hubspot.js` as a starting point. The HubSpot adapter is ~120 lines and covers all five functions — it's the canonical reference implementation.

---

## Testing an adapter without burning Twilio minutes

You can test `logCallNote` directly without placing a real call:

```js
// scripts/test-adapter.js
require('dotenv').config();
const crm = require('./src/services/crm');

crm.logCallNote({
  companyId: 'YOUR_TEST_COMPANY_ID',
  companyName: 'Acme Corp',
  toNumber: '+15550000000',
  structuredNote: '== PHONE TREE MAP ==\n1. Press 1 for Sales\n2. Press 2 for Support\nFastest path: Press 1',
  rawTranscript: 'Thank you for calling Acme. Press 1 for Sales. Press 2 for Support.',
  duration: '42',
  callSid: 'CA_test_' + Date.now(),
}).then(result => {
  console.log('Note created:', result);
}).catch(err => {
  console.error('Failed:', err.message);
});
```

Run with `node scripts/test-adapter.js` and verify the note appears on the company record in your CRM.

---

## PR expectations

- **One CRM per PR.** Keep adapter PRs focused — don't bundle multiple CRMs or unrelated changes.
- **Include a docs update.** Add your CRM to the Roadmap → completed list in `README.md` and note any CRM-specific setup steps (OAuth scopes, custom fields, etc.).
- **No Twilio credentials in tests.** Use the mock-transcript approach above.
- **Match code style.** CommonJS (`require`/`module.exports`), 2-space indent, single quotes, semicolons.

### Future enhancements

These are explicitly deferred from v0.1 — good first issues for contributors:

- **HubSpot webhook trigger** — auto-map on company creation; needs a PAT-compatible signature scheme (current implementation only works with OAuth apps)
- **Salesforce, Zoho, Pipedrive adapters** — implement the five-function contract above
- **Shared community IVR database** — query before calling to skip the wait if another Scout user already mapped the number
- **Docker Compose** — one-command local setup with Postgres included
- **SQLite fallback** — zero-config alternative to Postgres for local dev
