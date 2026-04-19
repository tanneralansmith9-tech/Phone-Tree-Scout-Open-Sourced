const axios = require('axios');

const BASE = 'https://api.hubapi.com';
const NOTE_EXPIRY_DAYS = 90;

const headers = () => ({
  Authorization: `Bearer ${process.env.HUBSPOT_ACCESS_TOKEN}`,
  'Content-Type': 'application/json',
});

async function getCompany(id) {
  const res = await axios.get(
    `${BASE}/crm/v3/objects/companies/${id}?properties=name,phone,last_phone_tree_mapping`,
    { headers: headers() }
  );
  return res.data;
}

async function findExistingScoutNote(companyId) {
  try {
    const res = await axios.post(
      `${BASE}/crm/v3/objects/notes/search`,
      {
        filters: [{ propertyName: 'associations.company', operator: 'EQ', value: companyId }],
        properties: ['hs_note_body', 'hs_timestamp', 'hs_createdate'],
        sorts: [{ propertyName: 'hs_createdate', direction: 'DESCENDING' }],
        limit: 20,
      },
      { headers: headers() }
    );

    const notes = res.data?.results || [];
    const scoutNote = notes.find(n =>
      n.properties?.hs_note_body?.includes('Phone Tree Scout') ||
      n.properties?.hs_note_body?.includes('PHONE TREE MAP')
    );

    if (!scoutNote) return null;

    const ageInDays = (Date.now() - new Date(scoutNote.properties.hs_createdate).getTime()) / (1000 * 60 * 60 * 24);

    if (ageInDays < NOTE_EXPIRY_DAYS) {
      console.log(`[HubSpot] Found fresh Scout note for company ${companyId} (${Math.round(ageInDays)} days old)`);
      return scoutNote;
    }

    console.log(`[HubSpot] Existing Scout note is stale (${Math.round(ageInDays)} days old) — will replace`);
    return null;
  } catch (err) {
    console.warn('[HubSpot] Could not check for existing notes:', err.message);
    return null;
  }
}

async function archiveNote(noteId) {
  try {
    await axios.delete(`${BASE}/crm/v3/objects/notes/${noteId}`, { headers: headers() });
    console.log(`[HubSpot] Archived old Scout note: ${noteId}`);
  } catch (err) {
    console.warn(`[HubSpot] Could not archive note ${noteId}:`, err.message);
  }
}

async function updateCompanyProperty(id, key, value) {
  await axios.patch(
    `${BASE}/crm/v3/objects/companies/${id}`,
    { properties: { [key]: value } },
    { headers: headers() }
  );
}

async function logCallNote({ companyId, companyName, toNumber, structuredNote, rawTranscript, duration, callSid }) {
  const timestamp = new Date().toISOString();
  const durationStr = duration ? `\nCall Duration: ${duration}s` : '';
  const noteBody = `${structuredNote}\nNumber Dialed: ${toNumber} | Call SID: ${callSid}${durationStr}`;

  const existingNote = await findExistingScoutNote(companyId);
  if (existingNote) await archiveNote(existingNote.id);

  const noteRes = await axios.post(
    `${BASE}/crm/v3/objects/notes`,
    {
      properties: {
        hs_note_body: noteBody,
        hs_timestamp: Date.now().toString(),
      },
      associations: [
        {
          to: { id: companyId },
          types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 190 }],
        },
      ],
    },
    { headers: headers() }
  );

  console.log(`[HubSpot] Structured note created: ${noteRes.data.id}`);

  try {
    await updateCompanyProperty(companyId, 'last_phone_tree_mapping', timestamp);
    console.log(`[HubSpot] Company ${companyId} last_phone_tree_mapping updated`);
  } catch (propErr) {
    console.warn(`[HubSpot] Could not update last_phone_tree_mapping: ${propErr.message}`);
    console.warn(`  → Create this in HubSpot: Company > Custom Properties > last_phone_tree_mapping`);
  }

  return noteRes.data;
}

module.exports = { getCompany, logCallNote, findExistingScoutNote, archiveNote, updateCompanyProperty };
