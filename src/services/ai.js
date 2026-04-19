/**
 * services/ai.js
 * GPT-powered transcript analysis for Phone Tree Scout.
 * Turns a raw transcript into a clean structured phone tree map.
 */

const OpenAI = require('openai');

let openai;
function getClient() {
  if (!openai) {
    openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return openai;
}

/**
 * analyzeTranscript()
 * Sends raw transcript to GPT and returns structured JSON,
 * then formats it into a clean readable note.
 */
async function analyzeTranscript(rawTranscript, companyName = 'Unknown Company') {
  if (!rawTranscript || rawTranscript.trim().length < 10) {
    return buildFallbackNote(companyName, 'No transcript captured — call may have ended before audio was received.');
  }

  const prompt = `You are analyzing a phone call transcript from a phone tree mapping tool.
Company called: ${companyName}

IMPORTANT: This transcript comes from speech recognition of an automated phone menu (IVR). The speech recognition often garbles the order of words and merges sentences incorrectly. For example it might capture "for utility services please press 1 for all other inquiries please press 2" as one run-on sentence. You need to carefully figure out which description goes with which key number.

The pattern is almost always: "[description], press [number]" or "press [number] for [description]". Pay close attention to which number follows which description.

TRANSCRIPT:
${rawTranscript}

Analyze this transcript and return ONLY a JSON object with these fields. Use null for any field where info was not found:

{
  "call_type": "ivr" or "human" or "voicemail" or "closed" or "unknown",
  "language_options": [
    {"key": "1", "description": "English"},
    {"key": "2", "description": "Spanish"}
  ],
  "entry_options": [
    {"key": "1", "description": "Water and Sewer"},
    {"key": "2", "description": "All Other Departments"}
  ],
  "fastest_path_to_human": "e.g. Press 0 at any time",
  "menu_options": [
    {"key": "1", "description": "Utility Services"},
    {"key": "2", "description": "All Other Inquiries"}
  ],
  "shortcuts": ["e.g. Press 0 for operator", "Say representative"],
  "office_hours": "e.g. Monday-Friday 8am-5pm",
  "notes": "any other useful info"
}

IMPORTANT: Keep all three option arrays separate. Language selection menus → "language_options". Top-level gateway/routing menus (where one option is "all other" or "more options") → "entry_options". The real department/service menu that comes after → "menu_options".

Return ONLY valid JSON. No markdown, no backticks, no explanation.`;

  try {
    const completion = await getClient().chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content: 'You extract phone tree data from transcripts and return clean JSON. Be precise. Only include information actually present in the transcript.\n\n- If the transcript contains a bilingual language-selection menu (e.g. "Para español oprima 2, for English press 1"), extract those into "language_options" — NOT "menu_options". The marker [Scout auto-pressed 1 for English] confirms navigation past that menu.\n\n- If the transcript contains a top-level gateway menu (e.g. "press 1 for water and sewer, press 2 for all other departments"), extract those into "entry_options" — NOT "menu_options". The marker [Scout auto-pressed X for more options] confirms navigation past that menu.\n\n- "menu_options" should only contain the real department/service menu that comes AFTER any language or gateway menus have been navigated.',
        },
        {
          role: 'user',
          content: prompt,
        },
      ],
      max_tokens: 600,
      temperature: 0.1,
    });

    const raw = completion.choices[0]?.message?.content?.trim();

    if (!raw) {
      return buildFallbackNote(companyName, 'AI analysis returned empty response.');
    }

    let data;
    try {
      const cleaned = raw.replace(/```json|```/g, '').trim();
      data = JSON.parse(cleaned);
    } catch (e) {
      console.error('[AI] Failed to parse JSON, using raw response');
      return buildFallbackNote(companyName, 'AI returned unstructured response.\n\n' + raw);
    }

    const note = formatNote(companyName, data);
    console.log(`[AI] Transcript analyzed for ${companyName} — ${note.length} chars`);
    return note;

  } catch (err) {
    console.error('[AI] GPT analysis failed:', err.message);
    return buildFallbackNote(companyName, `AI analysis failed: ${err.message}\n\nRAW TRANSCRIPT:\n${rawTranscript}`);
  }
}

/**
 * formatNote()
 * Takes structured JSON data and formats it into a clean HubSpot note.
 */
function formatNote(companyName, data) {
  const lines = [];

  // Header
  lines.push('PHONE TREE MAP\u{1F5FA}\uFE0F:');

  // Language selection block
  if (data.language_options && data.language_options.length > 0) {
    lines.push('---------------------------');
    for (const opt of data.language_options) {
      lines.push(`Press ${opt.key} for ${opt.description}`);
    }
    lines.push('---------------------------');
  }

  // Gateway / entry menu block (e.g. "press 2 for all other departments")
  if (data.entry_options && data.entry_options.length > 0) {
    lines.push('---------------------------');
    for (const opt of data.entry_options) {
      lines.push(`Press ${opt.key} for ${opt.description}`);
    }
    lines.push('---------------------------');
  }

  // Menu options as bullet list
  if (data.menu_options && data.menu_options.length > 0) {
    for (const opt of data.menu_options) {
      lines.push(`x${opt.key}- ${opt.description}`);
    }
  }

  // Fastest path to human
  if (data.fastest_path_to_human) {
    lines.push(`Fastest path to human: ${data.fastest_path_to_human}`);
  }

  // Shortcuts
  if (data.shortcuts && data.shortcuts.length > 0) {
    for (const shortcut of data.shortcuts) {
      lines.push(`Shortcut: ${shortcut}`);
    }
  }

  // Office hours
  if (data.office_hours) {
    lines.push(`Hours: ${data.office_hours}`);
  }

  // Notes
  if (data.notes) {
    lines.push(`Notes: ${data.notes}`);
  }

  // Call type labels
  const typeLabels = {
    ivr: 'Automated Phone Tree (IVR)',
    human: 'Live Person Answered',
    voicemail: 'Voicemail / After Hours',
    closed: 'Office Closed',
    unknown: 'Unknown',
  };
  const callType = typeLabels[data.call_type] || data.call_type || 'Unknown';

  // Footer line with agency and type
  lines.push(`Agency: ${companyName.toUpperCase()} | Type: ${callType}`);

  return lines.join('<br>');
}

/**
 * buildFallbackNote()
 */
function buildFallbackNote(companyName, message) {
  return `PHONE TREE MAP\u{1F5FA}\uFE0F:<br>${message}<br>Agency: ${companyName.toUpperCase()}`;
}

module.exports = { analyzeTranscript };
