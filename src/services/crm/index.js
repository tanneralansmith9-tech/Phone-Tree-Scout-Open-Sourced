const provider = process.env.CRM_PROVIDER || 'hubspot';
const adapters = { hubspot: require('./hubspot') };
if (!adapters[provider]) {
  throw new Error(`Unknown CRM_PROVIDER: ${provider}. Supported: ${Object.keys(adapters).join(', ')}`);
}
module.exports = adapters[provider];
