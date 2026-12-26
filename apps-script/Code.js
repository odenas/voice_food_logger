var MODEL_NAME = "gemini-3.5-flash-lite"; // Note: Use the exact name found in your list
var GEMINI_API_KEY = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
const LOG_HEADERS = ['Date', 'Time', 'Day', 'Category', 'Details', 'Verbatim Text', 'Log ID'];
const SUB_HEADERS = ['Log ID', 'Logged At', 'Time Zone', 'Verbatim Text', 'Status', 'Result'];
const CATEGORIES = ['food', 'exercise', 'mood status', 'physical status', 'weight', 'general note'];

function doPost(e) {
  let data;
  let legacy = false;
  let status = 'invalid_request';
  try {
    data = JSON.parse(e.postData.contents);
    legacy = data.schemaVersion === undefined;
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
    const context = Utilities.formatDate(reference, zone, 'yyyy-MM-dd HH:mm:ss EEEE') + ' ' + zone;
    status = 'write_failed';
    const book = SpreadsheetApp.getActiveSpreadsheet();
    if (!legacy) {
      const saved = locked(() => submission(book, data));
      if (saved) return reply(saved, false);
    }
    // 1. AI Extraction with Time Logic
    status = 'parse_failed';
    let event;
    try {
      const parsed = callGemini(data.rawText, context);
      if (!CATEGORIES.includes(parsed.category) || typeof parsed.details !== 'string' ||
          !parsed.details.trim() || parsed.details.length > 2000) throw Error();
      calendarDay(parsed.timestamp);
      event = {category: parsed.category, details: parsed.details, timestamp: parsed.timestamp};
    } catch (error) {
      if (!legacy) {
        status = 'write_failed';
        return reply(locked(() => submission(book, data, null)), false);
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
    if (name === 'Logs' && existing[6] === '' && headers.slice(0, 6).every((h, i) => existing[i] === h)) {
      if (sheet.getLastColumn() > 6) throw Error();
      sheet.getRange(1, 7).setValues([['Log ID']]);
    } else if (headers.some((h, i) => existing[i] !== h)) throw Error();
  }
  return sheet;
}

function findId(sheet, column, id) {
  const count = sheet.getLastRow() - 1;
  if (!count) return null;
  const match = sheet.getRange(2, column, count).createTextFinder(id).matchEntireCell(true).findNext();
  return match && match.getRow();
}

function submission(book, data, event) {
  const sheet = table(book, 'Submissions', SUB_HEADERS);
  const id = data.logId;
  const row = findId(sheet, 1, id);
  if (!row) {
    if (event !== undefined) throw Error();
    sheet.appendRow([id, "'" + data.loggedAt, data.timeZone, "'" + data.rawText, 'pending', '']);
    return null;
  }
  const [, loggedAt, zone, text, state, json] = sheet.getRange(row, 1, 1, 6).getValues()[0];
  if (loggedAt !== data.loggedAt || zone !== data.timeZone || text !== data.rawText) return failure(id, 'conflict');
  if (state === 'processed') return JSON.parse(json);
  const update = (status, value) => sheet.getRange(row, 5, 1, 2).setValues([[status, value]]);
  if (state === 'prepared') event = JSON.parse(json);
  if (event === undefined) return null;
  if (event === null) {
    update('parse_failed', '');
    return failure(id, 'parse_failed');
  }
  if (state !== 'prepared') {
    update('prepared', JSON.stringify(event));
    SpreadsheetApp.flush();
  }
  const result = appendEvent(book, text, id, event);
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
function appendEvent(book, text, id, event) {
  const sheet = table(book, 'Logs', LOG_HEADERS);
  const [date, time] = event.timestamp.split(' ');
  if (!id || !findId(sheet, 7, id)) {
    sheet.appendRow([date, time, calendarDay(event.timestamp), event.category, "'" + event.details, "'" + text, id]);
  }
  return {success: true, logId: id, message: `Logged as ${event.category} at ${time}`, events: [event]};
}

function callGemini(text, contextTime) {
  if (!GEMINI_API_KEY) throw Error();
  var url = "https://generativelanguage.googleapis.com/v1/models/" + MODEL_NAME + ":generateContent";
  var prompt = "Current System Time: " + contextTime + "\n" +
               "Analyze this text: " + JSON.stringify(text) + "\n\n" +
               "Tasks:\n" +
               "1. Category: Must be one of: " + CATEGORIES.join(', ') + ".\n" +
               "2. Details: Short summary of the action/item.\n" +
               "3. Timestamp: Resolve relative times against Current System Time in its local zone. If no time is mentioned, use Current System Time.\n\n" +
               'Return ONLY JSON in this format: {"category": "...", "details": "...", "timestamp": "YYYY-MM-DD HH:mm:ss"}';
  var response = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', headers: {'x-goog-api-key': GEMINI_API_KEY},
    payload: JSON.stringify({contents: [{parts: [{text: prompt}]}], generationConfig: {response_mime_type: 'application/json'}}),
    muteHttpExceptions: true
  });
  if (response.getResponseCode() !== 200) throw Error();
  var json = JSON.parse(response.getContentText());
  return JSON.parse(json.candidates[0].content.parts[0].text);
}
