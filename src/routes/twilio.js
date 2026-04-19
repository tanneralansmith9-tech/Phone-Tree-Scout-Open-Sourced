/**
 * routes/twilio.js
 * Handles all Twilio call flow, smart call ending, and AI transcript analysis.
 */

const express = require('express');
const router = express.Router();
const twilio = require('twilio');
const callStore = require('../callStore');
const crm = require('../services/crm');
const { analyzeTranscript } = require('../services/ai');
const { isBusinessHours } = require('../utils/hours');
const { validateTwilioRequest } = require('../utils/twilioAuth');
const { normalizePhone } = require('../utils/phone');
const { startScoutCall } = require('../utils/twilioCall');

const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

// How many seconds of silence after content before we end the call
const SILENCE_TIMEOUT_SECONDS = 8;

/**
 * detectLanguageMenu()
 * Returns true if the speech snippet looks like a language-selection prompt.
 * Handles both Spanish/English bilingual menus AND English-only callouts
 * like "for English, please press 1" (common in multilingual city IVRs).
 */
function detectLanguageMenu(text) {
  // Pattern 1: explicit "for English press X" or "press X for English"
  if (/for\s+english[,.]?\s+(?:please\s+)?press\s+\d+/i.test(text)) return true;
  if (/press\s+\d+\s+for\s+english/i.test(text)) return true;
  if (/english[,.]?\s+(?:please\s+)?press\s+\d+/i.test(text)) return true;

  // Pattern 2: Spanish + English both present (original bilingual detection)
  const lower = text.toLowerCase();
  const hasSpanish = lower.includes('español') || lower.includes('espanol');
  const hasEnglish = lower.includes('english') || lower.includes('for english');
  if (hasSpanish && hasEnglish) return true;

  return false;
}

/**
 * extractLanguageDigit()
 * Extracts the digit to press for English from a speech string.
 * Falls back to '1' if it can't be determined (English is almost always 1).
 */
function extractLanguageDigit(text) {
  const patterns = [
    /for\s+english[,.]?\s+(?:please\s+)?press\s+(\d+)/i,
    /english[,.]?\s+(?:please\s+)?press\s+(\d+)/i,
    /press\s+(\d+)\s+for\s+english/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return match[1];
  }
  return '1'; // safe fallback
}

/**
 * detectGatewayMenu()
 * Returns true if the speech snippet looks like a top-level gateway menu where
 * one option leads to a broader menu (e.g. "press 2 for all other departments").
 * Common in government phone trees that gate the real tree behind "all other".
 */
function detectGatewayMenu(text) {
  const lower = text.toLowerCase();
  const gatewayPhrases = [
    'more options',
    'more menu options',
    'all other departments',
    'all other services',
    'all other inquiries',
    'all other questions',
    'all other calls',
    'general inquiries',
    'all departments',
    'other departments',
  ];
  return gatewayPhrases.some(phrase => lower.includes(phrase));
}

/**
 * extractGatewayDigit()
 * Extracts the digit to press for "more options" / "all other" from a speech string.
 * Tries several patterns: "press 2 for all other", "for all other press 2", etc.
 * Returns the digit as a string, or null if not found.
 */
function extractGatewayDigit(text) {
  const patterns = [
    // "press 2 for all other / more options"
    /press\s+(\d+)\s+for\s+(?:more|all|other)/i,
    // "for all other ... press 2" or "for more options, press 2"
    /for\s+(?:all\s+other|more(?:\s+menu)?\s+options|other\s+departments)[^.]*?press\s+(\d+)/i,
    // "all other ... press 2"
    /(?:all\s+other|more\s+options)[^.]*?press\s+(\d+)/i,
    // "2 for all other" (speech recognition sometimes drops "press")
    /(\d+)\s+for\s+(?:all\s+other|more\s+options)/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return match[1];
  }
  return null;
}

/**
 * Retry Queue — in-memory queue for calls that need retrying.
 */
const retryQueue = [];
const MAX_RETRIES = 3;

function addToRetryQueue(companyId, companyName, phone, reason) {
  const existing = retryQueue.find(item => item.companyId === companyId);
  if (existing) {
    existing.retryCount++;
    existing.lastReason = reason;
    return;
  }
  retryQueue.push({
    companyId,
    companyName,
    phone,
    reason,
    retryCount: 0,
    addedAt: new Date(),
  });
  console.log(`[Retry] Queued ${companyName} — reason: ${reason}`);
}

async function processRetryQueue() {
  if (retryQueue.length === 0) return;
  console.log(`[Retry] Processing queue — ${retryQueue.length} items`);

  const toProcess = [...retryQueue];

  for (const item of toProcess) {
    if (item.retryCount >= MAX_RETRIES) {
      const idx = retryQueue.indexOf(item);
      if (idx > -1) retryQueue.splice(idx, 1);
      console.log(`[Retry] Max retries reached for ${item.companyName} — removing`);
      continue;
    }

    if (!isBusinessHours('America/New_York')) continue;

    try {
      const cleanPhone = normalizePhone(item.phone);

      const call = await startScoutCall({
        to: cleanPhone,
        companyId: item.companyId,
        companyName: item.companyName,
      });

      callStore.initCall(call.sid, {
        companyId: item.companyId,
        companyName: item.companyName,
        toNumber: cleanPhone,
      });

      const idx = retryQueue.indexOf(item);
      if (idx > -1) retryQueue.splice(idx, 1);
      console.log(`[Retry] Retried ${item.companyName} — SID: ${call.sid}`);

      await new Promise(resolve => setTimeout(resolve, 5000));
    } catch (err) {
      console.error(`[Retry] Failed for ${item.companyName}:`, err.message);
      item.retryCount++;
    }
  }
}

// Check retry queue every 15 minutes
setInterval(processRetryQueue, 15 * 60 * 1000);

/**
 * POST /twilio/call
 * Initiates an outbound call with answering machine detection.
 */
router.post('/call', async (req, res) => {
  const { toNumber, companyId, companyName } = req.body;

  if (!toNumber || !companyId) {
    return res.status(400).json({ error: 'toNumber and companyId are required' });
  }

  try {
    const call = await startScoutCall({ to: toNumber, companyId, companyName: companyName || '' });

    callStore.initCall(call.sid, {
      companyId,
      companyName,
      toNumber,
    });

    const dashboardUrl = `${process.env.BASE_URL}/dashboard?callSid=${call.sid}&companyId=${companyId}`;
    res.json({ callSid: call.sid, dashboardUrl });

  } catch (err) {
    console.error('[Twilio] Error creating call:', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /twilio/amd-status
 * Async Answering Machine Detection callback.
 * Protected by Twilio signature validation.
 */
router.post('/amd-status', validateTwilioRequest, async (req, res) => {
  const { CallSid, AnsweredBy } = req.body;
  console.log(`[AMD] ${CallSid} answered by: ${AnsweredBy}`);

  if (AnsweredBy === 'fax') {
    console.log(`[AMD] Fax detected for ${CallSid} — hanging up`);
    try {
      await client.calls(CallSid).update({ status: 'completed' });
    } catch (err) {
      console.error('[AMD] Failed to hang up fax:', err.message);
    }
  } else if (AnsweredBy === 'human') {
    console.log(`[AMD] Human detected for ${CallSid} — keeping call alive to capture any IVR`);
    callStore.addTranscriptLine(CallSid, '[AMD: Human or AI voice detected — listening for phone tree]');
  }

  res.sendStatus(204);
});

/**
 * POST/GET /twilio/twiml
 * TwiML instructions for the call.
 */
router.all('/twiml', (req, res) => {
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();

  const gather = response.gather({
    input: 'speech dtmf',
    timeout: SILENCE_TIMEOUT_SECONDS,
    speechTimeout: 'auto',
    action: `${process.env.BASE_URL}/twilio/gather`,
    method: 'POST',
    profanityFilter: false,
  });

  gather.pause({ length: 1 });

  response.redirect({ method: 'POST' }, `${process.env.BASE_URL}/twilio/twiml-end`);

  res.type('text/xml');
  res.send(response.toString());
});

/**
 * POST /twilio/twiml-end
 */
router.post('/twiml-end', validateTwilioRequest, (req, res) => {
  const { CallSid } = req.body;
  console.log(`[TwiML] Silence timeout fired for ${CallSid} — ending call`);

  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();
  response.hangup();

  res.type('text/xml');
  res.send(response.toString());
});

/**
 * POST /twilio/gather
 */
router.post('/gather', validateTwilioRequest, (req, res) => {
  const { CallSid, SpeechResult, Digits, Confidence } = req.body;
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();

  if (SpeechResult) {
    const text = SpeechResult.trim();
    console.log(`[Gather] ${CallSid} speech: "${text}" (confidence: ${Confidence})`);
    callStore.addTranscriptLine(CallSid, text);

    const holdIndicators = [
      'please hold',
      'your call is being transferred',
      'transferring your call',
      'one moment please',
      'please wait',
      'connecting you now',
      'thank you for holding',
    ];

    const lowerText = text.toLowerCase();
    const isHoldDetected = holdIndicators.some(phrase => lowerText.includes(phrase));

    if (isHoldDetected) {
      console.log(`[Gather] Hold music indicator detected for ${CallSid} — ending call`);
      callStore.addTranscriptLine(CallSid, '[Hold/transfer detected — Scout ending call]');
      response.hangup();
      res.type('text/xml');
      res.send(response.toString());
      return;
    }

    // Language menu detection — auto-press the English digit
    const callState = callStore.getCall(CallSid);
    if (callState && !callState.languageSelected && detectLanguageMenu(text)) {
      const langDigit = extractLanguageDigit(text);
      callState.languageSelected = true;
      callStore.addTranscriptLine(CallSid, `[Scout auto-pressed ${langDigit} for English]`);
      console.log(`[Gather] Language menu detected for ${CallSid} — auto-pressing ${langDigit}`);

      const langResponse = new VoiceResponse();
      langResponse.play({ digits: langDigit });
      const langGather = langResponse.gather({
        input: 'speech dtmf',
        timeout: SILENCE_TIMEOUT_SECONDS,
        speechTimeout: 'auto',
        action: `${process.env.BASE_URL}/twilio/gather`,
        method: 'POST',
        profanityFilter: false,
      });
      langGather.pause({ length: 1 });
      langResponse.redirect({ method: 'POST' }, `${process.env.BASE_URL}/twilio/twiml-end`);

      res.type('text/xml');
      res.send(langResponse.toString());
      return;
    }

    // Gateway menu detection — auto-press the "all other / more options" digit
    if (callState && !callState.gatewaySelected && detectGatewayMenu(text)) {
      const digit = extractGatewayDigit(text);
      if (digit) {
        callState.gatewaySelected = true;
        callStore.addTranscriptLine(CallSid, `[Scout auto-pressed ${digit} for more options]`);
        console.log(`[Gather] Gateway menu detected for ${CallSid} — auto-pressing ${digit}`);

        const gatewayResponse = new VoiceResponse();
        gatewayResponse.play({ digits: digit });
        const gatewayGather = gatewayResponse.gather({
          input: 'speech dtmf',
          timeout: SILENCE_TIMEOUT_SECONDS,
          speechTimeout: 'auto',
          action: `${process.env.BASE_URL}/twilio/gather`,
          method: 'POST',
          profanityFilter: false,
        });
        gatewayGather.pause({ length: 1 });
        gatewayResponse.redirect({ method: 'POST' }, `${process.env.BASE_URL}/twilio/twiml-end`);

        res.type('text/xml');
        res.send(gatewayResponse.toString());
        return;
      }
      // If we can't extract the digit, fall through and let AI handle it normally
      console.log(`[Gather] Gateway menu detected for ${CallSid} but could not extract digit — continuing normally`);
    }
  }

  if (Digits) {
    callStore.addTranscriptLine(CallSid, `[DTMF] Pressed: ${Digits}`);
  }

  const gather = response.gather({
    input: 'speech dtmf',
    timeout: SILENCE_TIMEOUT_SECONDS,
    speechTimeout: 'auto',
    action: `${process.env.BASE_URL}/twilio/gather`,
    method: 'POST',
    profanityFilter: false,
  });

  gather.pause({ length: 1 });

  response.redirect({ method: 'POST' }, `${process.env.BASE_URL}/twilio/twiml-end`);

  res.type('text/xml');
  res.send(response.toString());
});

/**
 * POST /twilio/status
 * Handles call status callbacks.
 * On 'completed' → runs AI analysis → saves note to HubSpot.
 */
router.post('/status', validateTwilioRequest, async (req, res) => {
  const { CallSid, CallStatus, Duration } = req.body;
  console.log(`[Status] ${CallSid} → ${CallStatus}`);

  callStore.setStatus(CallSid, CallStatus);

  if (CallStatus === 'completed') {
    const call = callStore.getCall(CallSid);

    if (call && !call.noteLogged) {
      call.noteLogged = true;

      const transcript = callStore.getTranscript(CallSid);
      const rawTranscript = transcript.map((l) => l.text).join('\n');

      console.log(`[Status] Running AI analysis for ${call.meta.companyName}...`);

      const structuredNote = await analyzeTranscript(rawTranscript, call.meta.companyName);

      // Check for retry signals (office closed, voicemail, etc.)
      const lowerTranscript = rawTranscript.toLowerCase();
      const retrySignals = [
        'office is closed',
        'office is currently closed',
        'our hours are',
        'call back during',
        'call us back',
        'business hours',
        'currently unavailable',
        'leave a message',
        'no one is available',
      ];
      const needsRetry = retrySignals.some(signal => lowerTranscript.includes(signal));

      if (needsRetry) {
        console.log(`[Status] Retry signal detected for ${call.meta.companyName}`);
        addToRetryQueue(
          call.meta.companyId,
          call.meta.companyName,
          call.meta.toNumber,
          'closed_or_unavailable'
        );
      }

      // Broadcast the AI result to the dashboard
      callStore.broadcast(CallSid, {
        type: 'ai_note',
        data: { note: structuredNote }
      });

      try {
        await crm.logCallNote({
          companyId: call.meta.companyId,
          companyName: call.meta.companyName,
          toNumber: call.meta.toNumber,
          structuredNote,
          rawTranscript,
          duration: Duration,
          callSid: CallSid,
        });
        console.log(`[HubSpot] Structured note logged for company ${call.meta.companyId}`);
      } catch (err) {
        console.error('[HubSpot] Failed to log note:', err.message);
      }
    }
  }

  res.sendStatus(204);
});

/**
 * POST /twilio/hangup
 * Manual hang up a call by SID (from dashboard button).
 */
router.post('/hangup', async (req, res) => {
  const { callSid } = req.body;
  if (!callSid) return res.status(400).json({ error: 'callSid required' });

  try {
    await client.calls(callSid).update({ status: 'completed' });
    callStore.setStatus(callSid, 'completed');
    res.json({ success: true });
  } catch (err) {
    console.error('[Hangup] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /twilio/auto-map
 * Triggered from HubSpot card (Scout IVR button).
 */
router.post('/auto-map', async (req, res) => {
  const { companyId } = req.body;

  if (!companyId) {
    return res.status(400).json({ error: 'companyId required' });
  }

  const accessToken = process.env.HUBSPOT_ACCESS_TOKEN;
  if (!accessToken) {
    return res.status(500).json({ error: 'HUBSPOT_ACCESS_TOKEN not configured' });
  }

  try {
    const response = await fetch(
      `https://api.hubapi.com/crm/v3/objects/companies/${companyId}?properties=name,phone,timezone`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (!response.ok) {
      console.error(`[Auto-Map] HubSpot API error: ${response.status}`);
      return res.status(500).json({ error: 'Failed to fetch company from HubSpot' });
    }

    const company = await response.json();
    const companyName = company.properties.name || 'Unknown';
    const phone = company.properties.phone;
    const timezone = company.properties.timezone || 'America/New_York';

    if (!phone) {
      console.log(`[Auto-Map] No phone for company ${companyId} — skipping`);
      return res.json({ status: 'skipped', reason: 'no_phone' });
    }

    if (!isBusinessHours(timezone)) {
      addToRetryQueue(companyId, companyName, phone, 'outside_hours');
      console.log(`[Auto-Map] Outside business hours for ${companyName} — queued`);
      return res.json({ status: 'queued', reason: 'outside_hours' });
    }

    const cleanPhone = normalizePhone(phone);

    const call = await startScoutCall({ to: cleanPhone, companyId, companyName });

    callStore.initCall(call.sid, {
      companyId,
      companyName,
      toNumber: cleanPhone,
    });
    console.log(`[Auto-Map] Call initiated for ${companyName} (${cleanPhone}) — SID: ${call.sid}`);

    res.json({ status: 'calling', callSid: call.sid });

  } catch (err) {
    console.error('[Auto-Map] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.isBusinessHours = isBusinessHours;
module.exports.addToRetryQueue = addToRetryQueue;
