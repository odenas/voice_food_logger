function runStagingTests() {
  testCapture();
  testProcessing();
  testCompatibility();
  console.log('PASS: deterministic staging checks. Zero Gemini calls.');
}

function stagingCheck_(ok, label) {
  if (!ok) throw Error('FAIL: ' + label);
}

function stagingCase_() {
  const book = verifiedStagingBook_();
  const count = name => Math.max(0, (book.getSheetByName(name)?.getLastRow() || 0) - 1);
  const logs = count('Logs');
  const submissions = count('Submissions');
  const counts = (events, requests) => {
    SpreadsheetApp.flush();
    stagingCheck_(count('Logs') === logs + events && count('Submissions') === submissions + requests, 'row counts');
  };
  const request = (rawText, capabilities = ['captureOnly']) => ({schemaVersion:2, logId:Utilities.getUuid(),
    loggedAt:'2026-01-02T14:00:00-08:00', timeZone:'America/Los_Angeles', rawText, capabilities});
  let calls = 0;
  function post(data, fixture) {
    const output = handlePost_({postData:{contents:JSON.stringify(data)}}, () => {
      calls++;
      if (!fixture) throw Error('Unexpected extraction');
      return fixture;
    }).getContent();
    return data.schemaVersion ? JSON.parse(output) : output;
  }
  function source(data) {
    const sheet = book.getSheetByName('Submissions');
    const row = findId(sheet, 1, data.logId);
    stagingCheck_(row && row > submissions + 1, 'new submission ID');
    return sheet.getRange(row, 1, 1, SUB_HEADERS.length).getValues()[0];
  }
  return {book, counts, request, post, source, calls:() => calls};
}

function testCapture() {
  const t = stagingCase_();
  const data = t.request('Synthetic draft: tea at 9:30.');
  stagingCheck_(t.post(t.request('   ')).status === 'invalid_request', 'blank transcript');
  t.counts(0, 0);
  const saved = t.post(data);
  stagingCheck_(saved.success && saved.logId === data.logId && saved.status === 'stored' && saved.events.length === 0, 'receipt');
  stagingCheck_(JSON.stringify(t.post(data)) === JSON.stringify(saved), 'capture replay');
  stagingCheck_(t.post({...data, rawText:'Changed'}).status === 'conflict', 'ID conflict');
  const row = t.source(data);
  stagingCheck_(row[1] === data.loggedAt && row[2] === data.timeZone && row[3] === data.rawText && row[4] === 'pending' && row[11] === 'captureOnly', 'exact transcript and pending state');
  stagingCheck_(t.calls() === 0, 'capture invoked an extractor');
  t.counts(0, 1);
  console.log('PASS: capture, exact storage, duplicate and conflict handling');
}

function stagingEvents_() {
  const shared = {date:'2026-01-02', time:'08:00:00', precision:'hour', timeSource:'explicit', occasion:1, quantity:null};
  return {events:[
    {...shared, category:'food', subcategory:'breakfast', details:'Oatmeal', items:[{name:'oatmeal',source:'reported',quantity:null,groups:['whole_grains']}]},
    {...shared, category:'beverage', subcategory:'tea', details:'Tea'},
    {...shared, category:'exercise', subcategory:'sport', details:'Soccer', occasion:2, time:'10:30:00', precision:'minute', duration:{value:1,unit:'hour'}}
  ]};
}

function testProcessing() {
  const t = stagingCase_();
  const data = t.request('Breakfast with oatmeal and tea at 8 AM. Soccer for an hour at 10:30 AM.');
  stagingCheck_(t.post(data).status === 'stored', 'worker setup');
  let calls = 0;
  const run = () => processPendingWith_((text, reference) => {
    calls++;
    stagingCheck_(text === data.rawText && reference.startsWith('2026-01-02 14:00:00'), 'worker input');
    return stagingEvents_();
  }, data.logId);
  run();
  run();
  const sub = t.source(data);
  stagingCheck_(calls === 1 && sub[4] === 'processed' && sub[6] === 3 && String(sub[7]) === PARSER_VERSION && sub[8] === EVENT_SCHEMA_VERSION, 'worker replay and provenance');
  t.counts(3, 1);
  const logs = t.book.getSheetByName('Logs');
  const rows = logs.getRange(logs.getLastRow()-2, 1, 3, LOG_HEADERS.length).getValues();
  rows.forEach((row, i) => {
    stagingCheck_(row[5] === data.rawText && row[6] === data.logId && row[7] === `${data.logId}:e${i+1}` && row[8] === `${data.logId}:o${i < 2 ? 1 : 2}`, 'linked event ' + (i+1));
  });
  stagingCheck_(rows[2][14] === 60 && JSON.parse(rows[0][19]).items[0].source === 'reported', 'normalization');
  const linked = logs.getRange(logs.getLastRow()-2, 6, 3, 1);
  stagingCheck_(linked.getFormulas().every(([formula]) => formula.includes('Submissions!')), 'lookup formulas');
  const sheet = t.book.getSheetByName('Submissions');
  const correction = data.rawText.replace('tea','green tea');
  sheet.getRange(findId(sheet, 1, data.logId), 4).setValue(correction);
  SpreadsheetApp.flush();
  stagingCheck_(linked.getValues().every(([text]) => text === correction), 'linked correction');
  const bad = t.request('Synthetic invalid output');
  stagingCheck_(t.post(bad).status === 'stored', 'failure setup');
  processPendingWith_(() => ({events:[]}), bad.logId);
  const failed = t.source(bad);
  stagingCheck_(failed[3] === bad.rawText && failed[4] === 'parse_failed', 'failed parse preserves transcript');
  t.counts(3, 2);
  console.log('PASS: worker, linkage, correction, replay and deliberate invalid fixture');
}

function testCompatibility() {
  const t = stagingCase_();
  const fixture = {category:'food', details:'Apple', timestamp:'2026-01-01 12:00:00'};
  const legacy = {rawText:'An apple yesterday at noon.'};
  stagingCheck_(t.post(legacy, fixture) === 'Logged as food at 12:00:00', 'legacy plain text');
  const single = t.request(legacy.rawText, []);
  const reply = t.post(single, fixture);
  stagingCheck_(reply.success && reply.logId === single.logId && reply.events.length === 1 && reply.events[0].timestamp === fixture.timestamp, 'v2 response');
  const multi = t.request('Dinner yesterday.', ['multiEvent']);
  const result = t.post(multi, {events:[{occasion:1, category:'food', subcategory:'dinner', details:'Dinner', date:'2026-01-01', time:null, timeSource:'relative', precision:'date_only', quantity:null}]});
  stagingCheck_(result.success && result.events[0].time === null && t.book.getSheetByName('Logs').getRange(t.book.getSheetByName('Logs').getLastRow(), 2).getValue() === '', 'date-only blank time');
  stagingCheck_(JSON.stringify(t.post(multi)) === JSON.stringify(result) && t.calls() === 3, 'multi-event replay');
  t.counts(3, 2);
  console.log('PASS: legacy, single-event and multi-event compatibility');
}
