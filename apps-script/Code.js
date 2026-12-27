var MODEL_NAME = "gemini-3.5-flash-lite"; // Note: Use the exact name found in your list
const LOG_HEADERS = ['Date', 'Time', 'Day', 'Category', 'Details', 'Verbatim Text', 'Log ID', 'Event ID',
  'Occasion ID', 'Logged At', 'Time Zone', 'Subcategory', 'Value', 'Unit', 'Duration Min', 'Intensity',
  'Tags', 'Time Source', 'Time Precision', 'Attributes', 'Corrected'];
const SUB_HEADERS = ['Log ID', 'Logged At', 'Time Zone', 'Verbatim Text', 'Status', 'Result',
  'Event Count', 'Parser Version', 'Event Schema Version', 'Model', 'Parsed At', 'Request Mode'];
const CATEGORIES = ['food', 'exercise', 'mood status', 'physical status', 'weight', 'general note'];

class ExtractionFailure extends Error {}

class GeminiFailure extends ExtractionFailure {
  constructor(message, status = 'service_error') {
    super(message);
    this.status = status;
  }
}

function doPost(e) {
  return handlePost_(e, callGemini);
}

function handlePost_(e, extract) {
  let data;
  let legacy = false;
  let status = 'invalid_request';
  try {
    data = JSON.parse(e.postData.contents);
    legacy = data.schemaVersion === undefined;
    if (data.capabilities !== undefined && !Array.isArray(data.capabilities)) throw Error();
    const captureOnly = !legacy && (data.capabilities || []).includes('captureOnly');
    data.multi = !legacy && (data.capabilities || []).includes('multiEvent');
    if (captureOnly && data.multi) throw Error();
    data.mode = captureOnly ? 'captureOnly' : data.multi ? 'multiEvent' : 'single';
    if (typeof data.rawText !== 'string' || !data.rawText.trim() || data.rawText.length > 8000) throw Error();
    // Get current time context for the AI
    let reference = new Date();
    let zone = Session.getScriptTimeZone();
    if (!legacy) {
      if (data.schemaVersion !== 2 || typeof data.logId !== 'string' ||
          !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(data.logId) ||
          typeof data.timeZone !== 'string' || !/^[A-Za-z_+0-9/-]{1,80}$/.test(data.timeZone) ||
          typeof data.loggedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(data.loggedAt)) throw Error();
      reference = new Date(data.loggedAt);
      zone = data.timeZone;
      if (!Number.isFinite(reference.getTime()) || Utilities.formatDate(reference, zone, 'yyyy-MM-dd HH:mm:ss') !== data.loggedAt.slice(0, 19).replace('T', ' ')) throw Error();
    }
    status = 'write_failed';
    const book = SpreadsheetApp.getActiveSpreadsheet();
    if (captureOnly) return reply(locked(() => storeTranscript(book, data)), false);
    const context = Utilities.formatDate(reference, zone, 'yyyy-MM-dd HH:mm:ss EEEE') + ' ' + zone;
    if (!legacy) {
      const saved = locked(() => submission(book, data));
      if (saved) return reply(saved, false);
    }
    // 1. AI Extraction with Time Logic
    status = 'parse_failed';
    let event;
    let stage = 'Gemini request';
    try {
      const parsed = extract(data.rawText, context, data.multi ? extractionPrompt(data) : null);
      if (data.multi) {
        stage = 'invalid multi-event output';
        event = prepareEvents(parsed, data);
      } else {
        stage = 'invalid category';
        if (!parsed || !CATEGORIES.includes(parsed.category)) throw Error();
        stage = 'invalid details';
        if (!nonempty(parsed.details)) throw Error();
        stage = 'invalid timestamp';
        calendarDay(parsed.timestamp);
        event = {category: parsed.category, details: parsed.details, timestamp: parsed.timestamp};
      }
    } catch (error) {
      console.warn('Extraction failed: ' + (error instanceof ExtractionFailure ? error.message : stage));
      const reason = error instanceof GeminiFailure ? error.status : 'parse_failed';
      status = reason;
      if (!legacy) {
        status = 'write_failed';
        return reply(locked(() => submission(book, data, null, reason)), false);
      }
      throw error;
    }
    status = 'write_failed';
    const result = locked(() => legacy ? appendEvent(book, data.rawText, '', event) : submission(book, data, event));
    return reply(result, legacy);
  } catch (error) {
    const id = data && typeof data.logId === 'string' ? data.logId.slice(0, 36) : '';
    return reply(failure(id, status), legacy);
  }
}

function failure(logId, status) {
  const messages = {invalid_request: 'Invalid submission.', parse_failed: 'Could not parse entry. Please retry.',
    service_unavailable: 'Logging service temporarily unavailable. Retry later.',
    service_error: 'Logging service rejected the request. Check backend configuration.',
    write_failed: 'Save not confirmed. Please retry.', conflict: 'Submission ID already used.'};
  return {success: false, logId, status, message: messages[status], events: []};
}

function reply(result, legacy) {
  const text = legacy ? (result.success ? '' : 'Error: ') + result.message : JSON.stringify(result);
  return ContentService.createTextOutput(text).setMimeType(legacy ? ContentService.MimeType.TEXT : ContentService.MimeType.JSON);
}

function locked(action) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const result = action();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

// 2. Prepare Spreadsheet
function table(book, name, headers) {
  const sheet = book.getSheetByName(name) || book.insertSheet(name);
  if (!sheet.getLastRow()) {
    sheet.appendRow(headers);
  } else {
    const existing = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    const width = sheet.getLastColumn();
    if (headers.slice(0, width).some((h, i) => existing[i] !== h)) throw Error();
    if (width < headers.length) {
      if (width !== 6 && !(name === 'Logs' && width === 7)) throw Error();
      sheet.getRange(1, width + 1, 1, headers.length - width).setValues([headers.slice(width)]);
    }
  }
  return sheet;
}

function findId(sheet, column, id) {
  const count = sheet.getLastRow() - 1;
  if (!count) return null;
  const match = sheet.getRange(2, column, count).createTextFinder(id).matchEntireCell(true).findNext();
  return match && match.getRow();
}

function storeTranscript(book, data) {
  const sheet = table(book, 'Submissions', SUB_HEADERS);
  const row = findId(sheet, 1, data.logId);
  if (row) {
    const [, loggedAt, zone, text] = sheet.getRange(row, 1, 1, 4).getValues()[0];
    const mode = sheet.getRange(row, 12).getValues()[0][0];
    if (mode !== 'captureOnly' || loggedAt !== data.loggedAt || zone !== data.timeZone || text !== data.rawText) {
      return failure(data.logId, 'conflict');
    }
  } else {
    sheet.appendRow([data.logId, "'" + data.loggedAt, data.timeZone, "'" + data.rawText,
      'pending', '', '', '', '', '', '', 'captureOnly']);
  }
  return {success:true, logId:data.logId, status:'stored', message:'Transcript saved.', events:[]};
}

function processPendingSubmissions() {
  processPendingWith_(callGemini);
}

function processPendingWith_(extract, onlyLogId) {
  const worker = LockService.getUserLock();
  if (!worker.tryLock(1)) return;
  try {
    const book = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = book.getSheetByName('Submissions');
    if (!sheet || sheet.getLastRow() < 2) return;
    const count = sheet.getLastRow() - 1;
    const states = sheet.getRange(2, 5, count, 1).getValues();
    const modes = sheet.getRange(2, 12, count, 1).getValues();
    const deadline = Date.now() + 240000;
    let attempted = 0;
    for (let i = 0; i < count && attempted < 5 && Date.now() < deadline; i++) {
      if (modes[i][0] !== 'captureOnly' || !['pending','prepared'].includes(states[i][0])) continue;
      const [logId, loggedAt, timeZone, rawText, state] = sheet.getRange(i+2, 1, 1, 5).getValues()[0];
      if (onlyLogId && logId !== onlyLogId) continue;
      const data = {logId, loggedAt, timeZone, rawText, multi:true, mode:'captureOnly'};
      attempted++;
      try {
        if (state === 'prepared') {
          locked(() => submission(book, data));
          continue;
        }
        if (state !== 'pending') continue;
        let result;
        let reason;
        try {
          if (typeof rawText !== 'string' || !rawText.trim() || rawText.length > 8000) throw Error();
          const reference = Utilities.formatDate(new Date(loggedAt), timeZone, 'yyyy-MM-dd HH:mm:ss EEEE') + ' ' + timeZone;
          result = prepareEvents(extract(rawText, reference, extractionPrompt(data)), data);
        } catch (error) {
          result = null;
          reason = error instanceof GeminiFailure ? error.status : 'parse_failed';
          console.warn('Background extraction failed: ' + (error instanceof ExtractionFailure ? error.message : reason));
        }
        locked(() => submission(book, data, result, reason));
      } catch (error) {
        console.warn('Background write incomplete; pending or prepared submission retained.');
      }
    }
  } finally {
    worker.releaseLock();
  }
}

function submission(book, data, event, reason) {
  const sheet = table(book, 'Submissions', SUB_HEADERS);
  const id = data.logId;
  const row = findId(sheet, 1, id);
  const mode = data.mode;
  if (!row) {
    if (event !== undefined) throw Error();
    sheet.appendRow([id, "'" + data.loggedAt, data.timeZone, "'" + data.rawText, 'pending', '', '', '', '', '', '', mode]);
    return null;
  }
  const [, loggedAt, zone, text, state, json, , , , , , savedMode] = sheet.getRange(row, 1, 1, SUB_HEADERS.length).getValues()[0];
  if ((savedMode || 'single') !== mode || loggedAt !== data.loggedAt || zone !== data.timeZone || text !== data.rawText) return failure(id, 'conflict');
  if (state === 'processed') return JSON.parse(json);
  const update = (status, value) => sheet.getRange(row, 5, 1, 2).setValues([[status, value]]);
  if (state === 'prepared') event = JSON.parse(json);
  if (event === undefined) return null;
  if (event === null) {
    update(reason, '');
    return failure(id, reason);
  }
  if (state !== 'prepared') {
    if (data.multi) {
      sheet.getRange(row, 5, 1, 7).setValues([['prepared', JSON.stringify(event), event.events.length,
        event.parserVersion, event.eventSchemaVersion, event.model, event.parsedAt]]);
    } else {
      update('prepared', JSON.stringify(event));
    }
    SpreadsheetApp.flush();
  }
  const result = data.multi ? appendStructured(book, data, event) : appendEvent(book, text, id, event);
  SpreadsheetApp.flush();
  update('processed', JSON.stringify(result));
  return result;
}

// 3. Parse the AI-adjusted timestamp
function calendarDay(timestamp) {
  if (typeof timestamp !== 'string' || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(timestamp)) throw Error();
  const iso = timestamp.replace(' ', 'T');
  const date = new Date(iso + 'Z');
  if (date.toISOString().slice(0, 19) !== iso) throw Error();
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][date.getUTCDay()];
}

// 4. Log to Sheet
const VERBATIM_LOOKUP = '=IFNA(VLOOKUP(INDEX(G:G,ROW()),Submissions!A:D,4,FALSE),"")';

function appendEvent(book, text, id, event) {
  const sheet = table(book, 'Logs', LOG_HEADERS);
  const [date, time] = event.timestamp.split(' ');
  if (!id || !findId(sheet, 7, id)) {
    sheet.appendRow([date, time, calendarDay(event.timestamp), event.category, "'" + event.details, id ? VERBATIM_LOOKUP : "'" + text, id]);
  }
  return {success: true, logId: id, message: `Logged as ${event.category} at ${time}`, events: [event]};
}

function appendStructured(book, data, result) {
  const sheet = table(book, 'Logs', LOG_HEADERS);
  for (const event of result.events) {
    if (findId(sheet, 8, event.eventId)) continue;
    const {date, time, category, details, eventId, occasionId, subcategory, timeSource, precision,
      quantity, durationMin, intensity, tags = [], ...attributes} = event;
    const groups = (event.items || []).filter(item => item.source === 'reported').flatMap(item => item.groups);
    const labels = [...new Set([...tags.filter(tag => !FOOD_GROUPS.includes(tag)), ...groups])].join(', ');
    const day = calendarDay(date + ' ' + (time || '00:00:00'));
    sheet.appendRow([date, time || '', day, category, "'" + details, VERBATIM_LOOKUP, data.logId,
      eventId, occasionId, "'" + data.loggedAt, data.timeZone, subcategory, quantity ? quantity.value : '',
      quantity ? "'" + quantity.unit : '', durationMin || '', intensity || '', labels ? "'" + labels : '',
      timeSource, precision, JSON.stringify({...attributes, quantity}), false]);
  }
  return result;
}

function retryAfterMs(headers) {
  const key = Object.keys(headers).find(name => name.toLowerCase() === 'retry-after');
  if (!key) return 0;
  const value = String(headers[key]).trim();
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  return Math.max(0, Date.parse(value) - Date.now()) || 0;
}

function fetchGemini(url, payload) {
  const GEMINI_API_KEY = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!GEMINI_API_KEY) throw new GeminiFailure('missing configuration');
  const deadline = Date.now() + 30000;
  let lastFailure = 'retry budget exhausted';
  for (let attempt = 0; attempt < 4; attempt++) {
    const timeoutSeconds = Math.floor((deadline - Date.now()) / 1000);
    if (timeoutSeconds < 1) break;
    let response;
    try {
      response = UrlFetchApp.fetch(url, {
        method: 'post', contentType: 'application/json', headers: {'x-goog-api-key': GEMINI_API_KEY},
        payload, muteHttpExceptions: true, timeoutSeconds
      });
    } catch (error) {
      throw new GeminiFailure('transport failure', 'service_unavailable');
    }
    const code = response.getResponseCode();
    if (code === 200) return response;
    lastFailure = `HTTP ${code}`;
    if (![429, 500, 502, 503, 504].includes(code)) throw new GeminiFailure(lastFailure);
    if (attempt === 3) break;
    const delay = Math.max(1000 * 2 ** attempt, retryAfterMs(response.getHeaders())) + Math.floor(Math.random() * 250);
    if (Date.now() + delay + 1000 > deadline) break;
    Utilities.sleep(delay);
  }
  throw new GeminiFailure(lastFailure, 'service_unavailable');
}

function callGemini(text, contextTime, structuredPrompt) {
  const api = structuredPrompt ? 'v1beta' : 'v1';
  const url = `https://generativelanguage.googleapis.com/${api}/models/${MODEL_NAME}:generateContent`;
  var prompt = structuredPrompt || "Current System Time: " + contextTime + "\n" +
               "Analyze this text: " + JSON.stringify(text) + "\n\n" +
               "Tasks:\n" +
               "1. Category: Must be one of: " + CATEGORIES.join(', ') + ".\n" +
               "2. Details: Short summary of the action/item.\n" +
               "3. Timestamp: Resolve relative times against Current System Time in its local zone. If no time is mentioned, use Current System Time.\n\n" +
               'Return ONLY JSON in this format: {"category": "...", "details": "...", "timestamp": "YYYY-MM-DD HH:mm:ss"}';
  const generationConfig = {responseMimeType: 'application/json'};
  if (structuredPrompt) generationConfig.responseJsonSchema = extractionSchema();
  const response = fetchGemini(url, JSON.stringify({contents: [{parts: [{text: prompt}]}], generationConfig}));
  try {
    const json = JSON.parse(response.getContentText());
    const textPart = json?.candidates?.[0]?.content?.parts?.find(part => !part.thought && typeof part.text === 'string' && part.text.trim());
    if (!textPart) throw new ExtractionFailure('missing candidate text');
    return JSON.parse(textPart.text);
  } catch (error) {
    if (error instanceof SyntaxError) throw new ExtractionFailure('invalid JSON');
    throw error;
  }
}
