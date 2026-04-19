const twilio = require('twilio');

const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

async function startScoutCall({ to, companyId, companyName }) {
  return client.calls.create({
    to,
    from: process.env.TWILIO_PHONE_NUMBER,
    machineDetection: 'DetectMessageEnd',
    machineDetectionTimeout: 30,
    asyncAmd: 'true',
    asyncAmdStatusCallback: `${process.env.BASE_URL}/twilio/amd-status`,
    asyncAmdStatusCallbackMethod: 'POST',
    url: `${process.env.BASE_URL}/twilio/twiml?companyId=${encodeURIComponent(companyId)}&companyName=${encodeURIComponent(companyName || '')}`,
    statusCallback: `${process.env.BASE_URL}/twilio/status`,
    statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'],
    statusCallbackMethod: 'POST',
  });
}

module.exports = { startScoutCall };
