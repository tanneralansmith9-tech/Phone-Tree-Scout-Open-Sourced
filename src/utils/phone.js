function normalizePhone(raw) {
  let clean = raw.replace(/[^0-9+]/g, '');
  if (!clean.startsWith('+')) clean = '+1' + clean;
  return clean;
}

module.exports = { normalizePhone };
