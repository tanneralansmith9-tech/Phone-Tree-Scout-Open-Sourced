const twilio = require('twilio');

function validateTwilioRequest(req, res, next) {
  const signature = req.headers['x-twilio-signature'];
  const url = `${process.env.BASE_URL}${req.originalUrl}`;
  const valid = twilio.validateRequest(
    process.env.TWILIO_AUTH_TOKEN,
    signature,
    url,
    req.body || {}
  );
  if (!valid) {
    console.warn(`[Twilio] Invalid signature on ${req.originalUrl} — rejecting`);
    return res.sendStatus(403);
  }
  next();
}

module.exports = { validateTwilioRequest };
