# Phone Tree Scout

**Automatically map any company's phone tree and save a structured note directly to the CRM.**

Phone Tree Scout calls a target company using Twilio, listens to the IVR menu, and uses OpenAI to produce a structured map showing every option, the fastest path to a human, shortcuts, and office hours — then logs the result as a note on the company record in your CRM. No more guessing which number to press.

---

## Shared IVR database (hosted version)

The hosted version of Phone Tree Scout maintains a shared database of already-mapped IVRs. Before placing a call, it checks whether another Scout user has already mapped that number — if so, you get the result instantly. Self-hosted instances call directly.

---

## Self-host in 5 minutes

### Prerequisites

- Node.js 20+
- A PostgreSQL database
- A Twilio account with a phone number
- An OpenAI API key
- A HubSpot account with a Private App

### Setup

```bash
git clone https://github.com/your-org/phone-tree-scout.git
cd phone-tree-scout
npm install
cp .env.example .env
# fill in .env, then:
npm start
```

Tables are created automatically on first boot. Hit `GET /health` to confirm the server is up.

---

## How it works

```
HubSpot CRM card / bookmarklet
        │
        ▼
  POST /twilio/auto-map
        │
        ▼
  Twilio outbound call ──► IVR system
        │                      │
        │  speech / DTMF       │
        ◄──────────────────────┘
        │
        ▼
  /twilio/gather  (loops, builds transcript)
        │
        ▼
  /twilio/status  (call complete)
        │
        ▼
  OpenAI — analyzeTranscript()
        │
        ▼
  CRM adapter — logCallNote()
        │
        ▼
  Note on company record + last_phone_tree_mapping updated
```

Auto-detection handles language menus ("press 1 for English") and gateway menus ("press 2 for all other departments") without any configuration.

---

## HubSpot setup

### 1. Create a Private App

In HubSpot: **Settings → Integrations → Private Apps → Create a private app**

Required scopes:
- `crm.objects.companies.read`
- `crm.objects.companies.write`
- `crm.objects.notes.read`
- `crm.objects.notes.write`

Copy the generated access token into `HUBSPOT_ACCESS_TOKEN` in your `.env`.

### 2. Create the CRM Card

In HubSpot: **Settings → Integrations → CRM Extensions → Create card**

- **Card name:** Scout IVR
- **Data fetch URL:** `https://your-deployment-url.com/hubspot/crm-card`
- **Object type:** Companies

### 3. Create the custom property

In HubSpot: **Settings → Properties → Company properties → Create property**

- **Label:** Last Phone Tree Mapping
- **Internal name:** `last_phone_tree_mapping`
- **Field type:** Date and time

This property tracks when a company was last mapped and drives the 90-day re-map cron.

---

## Twilio setup

1. Buy a phone number in the Twilio Console
2. Set `TWILIO_PHONE_NUMBER` to that number in E.164 format (e.g. `+15550000000`)
3. Twilio webhooks are configured dynamically via the API — no manual webhook URLs needed

---

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `TWILIO_ACCOUNT_SID` | Yes | Twilio account SID (starts with `AC`) |
| `TWILIO_AUTH_TOKEN` | Yes | Twilio auth token |
| `TWILIO_PHONE_NUMBER` | Yes | Your Twilio number in E.164 format |
| `OPENAI_API_KEY` | Yes | OpenAI API key for transcript analysis |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `HUBSPOT_ACCESS_TOKEN` | Yes | HubSpot Private App token (`pat-na1-...`) |
| `BASE_URL` | Yes | Public URL of your deployment (no trailing slash) |
| `PORT` | No | HTTP port (default: `3000`) |
| `CRM_PROVIDER` | No | CRM adapter to use (default: `hubspot`) |
| `NODE_ENV` | No | Set to `production` when deployed |

---

## Deploying

### Render

1. Fork this repo and connect it as a **Web Service** in [Render](https://render.com)
2. Build command: `npm install` · Start command: `npm start`
3. Add a **PostgreSQL** database from Render's dashboard; copy the internal connection string into `DATABASE_URL`
4. Set all remaining env vars in the Render dashboard

> Render free tier spins down after inactivity. Use the Starter plan for always-on uptime.

### Railway

1. Fork this repo and create a new project in [Railway](https://railway.app)
2. Add a PostgreSQL plugin — Railway injects `DATABASE_URL` automatically
3. Set remaining env vars in the Railway dashboard

### Self-host

Any Linux server with Node.js 20+ and PostgreSQL. Example with PM2:

```bash
npm install -g pm2
pm2 start src/index.js --name phone-tree-scout
pm2 save
```

---

## Adding other CRMs

Phone Tree Scout uses a CRM adapter interface so new integrations drop in cleanly. See [CONTRIBUTING.md](CONTRIBUTING.md) for the full adapter contract and a template stub.

**Roadmap:** Salesforce, Zoho, Pipedrive

---

## Roadmap

- [ ] Salesforce adapter
- [ ] Zoho CRM adapter
- [ ] Pipedrive adapter
- [ ] Shared community IVR database (query before calling — skip the wait if someone else already mapped it)
- [ ] HubSpot webhook trigger (auto-map on company creation)
- [ ] Docker Compose one-command setup
- [ ] SQLite fallback for zero-config local dev

---

## License

MIT — see [LICENSE](LICENSE).

---

## Why open source?

Phone Tree Scout started as an internal tool. The core IVR-mapping logic is useful to anyone running outbound sales from a CRM, so it felt wrong to keep it locked up. The hosted version covers infrastructure costs at cost; the open-source version gives you full control. Build on it, extend it, send a PR.
