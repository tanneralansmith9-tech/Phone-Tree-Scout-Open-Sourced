require('dotenv').config();
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const cors = require('cors');
const path = require('path');
const { initDB } = require('./services/db');
const callStore = require('./callStore');
const hubspotRoutes = require('./routes/hubspot');
const twilioRoutes = require('./routes/twilio');
const { isBusinessHours } = require('./utils/hours');
const { renderTemplate } = require('./utils/template');
const { normalizePhone } = require('./utils/phone');
const { startScoutCall } = require('./utils/twilioCall');
const { addToRetryQueue } = require('./routes/twilio');

const app = express();
const server = http.createServer(app);

// ── WebSocket server ──────────────────────────────────────────────────────────
const wss = new WebSocket.Server({ server, path: '/ws' });

wss.on('connection', (ws, req) => {
  const urlParams = new URL(req.url, `http://localhost`);
  const callSid = urlParams.searchParams.get('callSid');
  console.log(`[WS] Client connected for callSid: ${callSid}`);

  if (callSid) {
    callStore.addClient(callSid, ws);
  }

  ws.on('close', () => {
    if (callSid) callStore.removeClient(callSid, ws);
    console.log(`[WS] Client disconnected: ${callSid}`);
  });
});

// Make wss available to routes
app.set('wss', wss);

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.get('/scout-bookmarklet.js', (req, res) => {
  res.type('application/javascript').send(renderTemplate('scout-bookmarklet.js'));
});

app.get('/setup.html', (req, res) => {
  res.type('text/html').send(renderTemplate('setup.html'));
});

app.use(express.static(path.join(__dirname, '..', 'public')));

// ── Routes ────────────────────────────────────────────────────────────────────
app.use('/twilio', twilioRoutes);
app.use('/hubspot', hubspotRoutes);

// Dashboard page (served for /dashboard?callSid=xxx)
app.get('/dashboard', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'dashboard.html'));
});

// Health check
app.get('/health', (req, res) => res.json({ status: 'ok' }));

// ── Start ─────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;

// ── 90-Day Re-Map Cron Job ────────────────────────────────────────────────────
async function checkStaleCompanies() {
  console.log('[Cron] Checking for companies needing re-map...');

  try {
    const axios = require('axios');
    const accessToken = process.env.HUBSPOT_ACCESS_TOKEN;

    if (!accessToken) {
      console.log('[Cron] No HUBSPOT_ACCESS_TOKEN set — skipping');
      return;
    }

    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();

    const searchRes = await axios.post(
      'https://api.hubapi.com/crm/v3/objects/companies/search',
      {
        filterGroups: [
          {
            filters: [
              {
                propertyName: 'phone',
                operator: 'HAS_PROPERTY',
              },
              {
                propertyName: 'last_phone_tree_mapping',
                operator: 'LT',
                value: ninetyDaysAgo,
              },
            ],
          },
        ],
        properties: ['name', 'phone', 'timezone'],
        limit: 50,
      },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      }
    );

    const companies = searchRes.data.results;
    console.log(`[Cron] Found ${companies.length} stale companies`);

    for (const company of companies) {
      const companyId = company.id;
      const companyName = company.properties.name || 'Unknown';
      const phone = company.properties.phone;
      const timezone = company.properties.timezone || 'America/New_York';

      if (!isBusinessHours(timezone)) {
        addToRetryQueue(companyId, companyName, phone, 'outside_hours');
        console.log(`[Cron] Outside hours for ${companyName} — queued`);
        continue;
      }

      const cleanPhone = normalizePhone(phone);

      try {
        const call = await startScoutCall({ to: cleanPhone, companyId, companyName });

        callStore.initCall(call.sid, {
          companyId,
          companyName,
          toNumber: cleanPhone,
        });

        console.log(`[Cron] Triggered re-map for ${companyName} — SID: ${call.sid}`);
        await new Promise(resolve => setTimeout(resolve, 3000));
      } catch (err) {
        console.error(`[Cron] Failed to call ${companyName}:`, err.message);
      }
    }

  } catch (err) {
    console.error('[Cron] Error checking stale companies:', err.message);
  }
}

// ── Server Start ──────────────────────────────────────────────────────────────
initDB().then(() => {
  // Run re-map check once a day
  setInterval(checkStaleCompanies, 24 * 60 * 60 * 1000);

  server.listen(PORT, () => {
    console.log(`\n🚀 Phone Tree Scout running on port ${PORT}`);
    console.log(`   Dashboard: ${process.env.BASE_URL}/dashboard`);
    console.log(`   HubSpot CRM Card URL: ${process.env.BASE_URL}/hubspot/crm-card\n`);
  });
}).catch(err => {
  console.error('[DB] Failed to initialize:', err.message);
  process.exit(1);
});
