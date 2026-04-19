const fs = require('fs');
const path = require('path');

function renderTemplate(filename) {
  const filePath = path.join(__dirname, '..', '..', 'public', filename);
  const raw = fs.readFileSync(filePath, 'utf8');
  return raw.replace(/\{\{BASE_URL\}\}/g, process.env.BASE_URL || '');
}

module.exports = { renderTemplate };
