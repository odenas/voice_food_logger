const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const request = { schemaVersion: 2, logId: '00000000-0000-4000-8000-000000000001', rawText: 'apple an hour ago', loggedAt: '2026-01-02T00:15:00-08:00', timeZone: 'America/Los_Angeles' };
const event = { category: 'food', details: 'apple', timestamp: '2026-01-01 23:15:00' };
const headers = ['Date', 'Time', 'Day', 'Category', 'Details', 'Verbatim Text'];

function setup(mockGemini = true) {
  const tables = { Logs: [headers.slice()] };
  function sheet(name) {
    const rows = tables[name];
    return {
      getLastRow: () => rows.length,
      getLastColumn: () => Math.max(...rows.map(row => row.length)),
      appendRow: row => rows.push(Array.from(row, value => typeof value === 'string' ? value.replace(/^'/, '') : value)),
      getRange(r, c, n = 1, width = 1) {
        return {
          getFormulas: () => rows.slice(r - 1, r - 1 + n).map(row => [row[c - 1]?.startsWith('=') ? row[c - 1] : '']),
          getValue() { return this.getValues()[0][0]; },
          setValue(value) { this.setValues([[value]]); },
          getValues: () => rows.slice(r - 1, r - 1 + n).map(row => Array.from({length: width}, (_, i) => {
            const cell = row[c - 1 + i] ?? '';
            return cell === linkedText ? tables.Submissions.find(sub => sub[0] === row[6])?.[3] ?? '' : cell;
          })),
          setValues(values) { values.forEach((row, i) => row.forEach((v, j) => { rows[r - 1 + i][c - 1 + j] = v; })); },
          createTextFinder(id) {
            return { matchEntireCell() { return this; }, findNext() {
              const index = rows.findIndex(row => row[c - 1] === id);
              return index < 0 ? null : { getRow: () => index + 1 };
            }};
          }
        };
      }
    };
  }
  const book = { getSheetByName: name => tables[name] && sheet(name), insertSheet(name) { tables[name] = []; return sheet(name); } };
  const context = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({getProperty: () => 'synthetic'}) },
    Session: {getScriptTimeZone: () => 'America/Los_Angeles'},
    SpreadsheetApp: {getActiveSpreadsheet: () => book, flush() {}},
    LockService: {getScriptLock: () => ({waitLock() {}, releaseLock() {}}), getUserLock: () => ({tryLock: () => true, releaseLock() {}})},
    Utilities: {formatDate: (d, zone) => d.toLocaleString('sv-SE', {timeZone: zone})},
    ContentService: { MimeType: {JSON: 'json', TEXT: 'text'}, createTextOutput: text => ({setMimeType: type => type === 'json' ? JSON.parse(text) : text}) }
  });
  for (const file of ['Extraction.js', 'Code.js']) {
    vm.runInContext(fs.readFileSync(`${__dirname}/apps-script/${file}`, 'utf8'), context);
  }
  if (mockGemini) context.callGemini = () => event;
  return {tables, context, post: (data = request) => context.doPost({postData: {contents: JSON.stringify(data)}})};
}

test('staging release checks run independently without model access or touching other pending rows', () => {
  for (const suite of ['testCapture', 'testProcessing', 'testCompatibility', 'runStagingTests']) {
    const {context, tables, post} = setup(false);
    const {randomUUID} = require('node:crypto');
    context.Utilities.getUuid = randomUUID;
    let attempts = 0;
    context.PropertiesService = {getScriptProperties() { attempts++; throw Error(); }};
    context.UrlFetchApp = {fetch() { attempts++; throw Error(); }};
    context.verifiedStagingBook_ = context.SpreadsheetApp.getActiveSpreadsheet;
    context.ContentService.createTextOutput = text => ({setMimeType: () => ({getContent: () => text})});
    post({...request, capabilities:['captureOnly']});
    vm.runInContext(fs.readFileSync(`${__dirname}/staging/ReleaseChecks.js`, 'utf8'), context);
    context[suite]();
    assert.equal(attempts, 0);
    assert.equal(tables.Submissions[1][4], 'pending');
  }
});

function service(codes, output, headers = {}) {
  const env = setup(false);
  const calls = [], waits = [];
  let now = Date.UTC(2026, 0, 1);
  env.context.Date = class extends Date { static now() { return now; } };
  env.context.Utilities.sleep = ms => { waits.push(ms); now += ms; };
  env.context.UrlFetchApp = {fetch(url, options) {
    const code = codes[calls.length] ?? codes.at(-1);
    calls.push({url, config:JSON.parse(options.payload).generationConfig, timeout:options.timeoutSeconds});
    return {getResponseCode: () => code, getHeaders: () => headers,
      getContentText: () => JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify(output)}]}}]})};
  }};
  return {...env, calls, waits};
}

test('structured generation retries only the model call and stores one result', () => {
  const {post, calls, waits, tables} = service([503, 502, 500, 200], fixture('breakfast'));
  assert.equal(post(multi).success, true);
  assert.equal(post(multi).success, true);
  assert.equal(calls.length, 4);
  assert.equal(waits.length, 3);
  waits.forEach((ms, i) => assert.ok(ms >= 1000 * 2**i && ms < 1000 * 2**i + 250));
  assert.match(calls[0].url, /\/v1beta\/models\//);
  assert.ok(calls[3].timeout < calls[0].timeout);
  const config = calls[0].config;
  assert.equal(config.responseMimeType, 'application/json');
  const schema = config.responseJsonSchema.properties.events.items;
  assert.ok(schema.required.includes('time'));
  assert.deepEqual(schema.properties.category.enum.slice().sort(), ['beverage','exercise','food','general note','mood status','physical status','sleep','weight']);
  assert.ok(schema.properties.items.items.required.includes('source'));
  assert.equal(tables.Submissions.length, 2);
  assert.equal(tables.Logs.length, 4);
});

test('compact Gemini schema leaves subtype, ingredient groups and event limit to the backend', () => {
  const {context, post, tables} = setup();
  const events = context.extractionSchema().properties.events;
  assert.equal(events.maxItems, undefined);
  assert.equal(events.minItems, 1);
  const props = events.items.properties;
  assert.deepEqual(structuredClone(props.subcategory), {type: 'string'});
  assert.deepEqual(structuredClone(props.items.items.properties.groups.items), {type: 'string'});
  const invalidGroup = fixture('sandwich');
  invalidGroup.events[0].items[0].groups = ['unrecognized'];
  const dinner = fixture('dinner').events[0];
  for (const invalid of [invalidGroup, {events: [{...dinner, subcategory: 'walking'}]}, {events: Array(33).fill(dinner)}]) {
    context.callGemini = () => invalid;
    assert.equal(post(multi).status, 'parse_failed');
    assert.equal(tables.Logs.length, 1);
  }
});

test('rate limits honor Retry-After within budget and never sleep past it', () => {
  const brief = service([429,200], event, {'retry-after':'3'});
  assert.equal(brief.post().success, true);
  assert.ok(brief.waits[0] >= 3000);
  assert.match(brief.calls[0].url, /\/v1\/models\//);
  assert.equal(brief.calls[0].config.responseJsonSchema, undefined);
  const long = service([429], event, {'Retry-After':'Thu, 01 Jan 2026 00:02:00 GMT'});
  assert.equal(long.post().status, 'service_unavailable');
  assert.deepEqual(long.waits, []);
});

test('temporary failures stop after four attempts and recover with the same ID', () => {
  const env = service([504,503,503,503,200], fixture('dinner'));
  assert.equal(env.post(multi).status, 'service_unavailable');
  assert.equal(env.calls.length, 4);
  assert.equal(env.tables.Submissions[1][4], 'service_unavailable');
  assert.equal(env.tables.Logs.length, 1);
  assert.equal(env.post(multi).success, true);
  assert.equal(env.tables.Submissions.length, 2);
  assert.equal(env.tables.Logs.length, 2);
});

test('permanent HTTP and validation failures do not trigger retries', () => {
  for (const code of [400,401,403,200]) {
    const env = service([code], {events:[]});
    assert.equal(env.post(multi).status, code === 200 ? 'parse_failed' : 'service_error');
    assert.equal(env.calls.length, 1);
    assert.deepEqual(env.waits, []);
  }
});

test('parser diagnostics distinguish service and validation failures without logging data', () => {
  const {post, context, tables} = setup(false);
  const output = [];
  context.console = {warn: message => output.push(message)};
  const candidate = text => JSON.stringify({candidates: [{content: {parts: [{text}]}}]});
  for (const [code, body] of [[429, 'private body'], [200, '{}'], [200, candidate('private text')],
    [200, candidate(JSON.stringify({...event, category: 'unknown'}))], [200, candidate(JSON.stringify({...event, timestamp: 'invalid'}))]]) {
    context.UrlFetchApp = {fetch: () => ({getResponseCode: () => code, getHeaders: () => ({'Retry-After':'120'}), getContentText: () => body})};
    assert.equal(post().status, code === 429 ? 'service_unavailable' : 'parse_failed');
  }
  assert.deepEqual(output, ['Extraction failed: HTTP 429', 'Extraction failed: missing candidate text',
    'Extraction failed: invalid JSON', 'Extraction failed: invalid category', 'Extraction failed: invalid timestamp']);
  assert.equal(tables.Submissions.length, 2);
  context.UrlFetchApp = {fetch: () => ({getResponseCode: () => 200, getContentText: () => candidate(JSON.stringify(event))})};
  assert.equal(post().success, true);
  assert.equal(tables.Submissions.length, 2);
  assert.equal(tables.Logs.length, 2);
});

test('legacy returns plain text and preserves the existing columns', () => {
  const {post, tables} = setup();
  assert.equal(post({rawText: 'apple'}), 'Logged as food at 23:15:00');
  assert.deepEqual(tables.Logs[0].slice(0, 6), headers);
  assert.deepEqual(tables.Logs[1].slice(0, 6), ['2026-01-01', '23:15:00', 'Thursday', 'food', 'apple', 'apple']);
});

test('v2 anchors midnight to the phone and replays a completed submission', () => {
  const {post, tables, context} = setup();
  let time;
  context.callGemini = (_, reference) => { time = reference; return event; };
  const result = post();
  assert.match(time, /^2026-01-02 00:15:00/);
  assert.equal(result.success, true);
  assert.deepEqual(result.events, [event]);
  assert.equal(result.logId, request.logId);
  assert.equal(tables.Logs[1][6], request.logId);
  context.callGemini = () => { throw Error(); };
  assert.deepEqual(post(), result);
  assert.equal(post({...request, rawText: 'different'}).success, false);
  assert.equal(tables.Submissions.length, 2);
  assert.equal(tables.Logs.length, 2);
});

test('invalid requests and invalid AI timestamps do not create events; retries recover', () => {
  const {post, tables, context} = setup();
  assert.equal(post({...request, loggedAt: 'yesterday'}).success, false);
  assert.equal(tables.Submissions, undefined);
  context.callGemini = () => ({...event, timestamp: '2026-02-30 12:00:00'});
  assert.equal(post().status, 'parse_failed');
  assert.equal(tables.Logs.length, 1);
  assert.equal(tables.Submissions.length, 2);
  context.callGemini = () => event;
  assert.equal(post().success, true);
  assert.equal(tables.Submissions.length, 2);
});

test('unexpected spreadsheet columns are not overwritten', () => {
  const {post, tables} = setup();
  tables.Logs[0].push('User notes');
  assert.equal(post().status, 'write_failed');
  assert.deepEqual(tables.Logs, [[...headers, 'User notes']]);
});

test('overlapping requests return the first persisted result', () => {
  const {post, tables, context} = setup();
  let first;
  context.callGemini = () => {
    context.callGemini = () => event;
    first = post();
    return {...event, details: 'another interpretation'};
  };
  const second = post();
  assert.equal(first.success, true);
  assert.deepEqual(second, first);
  assert.equal(tables.Logs.length, 2);
});

test('a lost acknowledgement after append does not duplicate an event', () => {
  const {post, tables} = setup();
  tables.Logs.push = function(row) { Array.prototype.push.call(this, row); throw Error('lost acknowledgement'); };
  assert.equal(post().status, 'write_failed');
  assert.equal(post().success, true);
  assert.equal(tables.Logs.length, 2);
});

const multi = {...request, capabilities: ['multiEvent'], loggedAt: '2026-01-02T14:00:00-08:00'};
const fixture = name => structuredClone(require(`./plans/examples/${name}.json`));

const capture = {...multi, capabilities:['captureOnly'], rawText:'Lunch was tofu and barley soup'};
const linkedText = '=IFNA(VLOOKUP(INDEX(G:G,ROW()),Submissions!A:D,4,FALSE),"")';

test('fixture processing is scoped to one submission and cannot be selected by HTTP input', () => {
  const {context, tables, post} = setup(false);
  let calls = 0;
  context.UrlFetchApp = {fetch() { calls++; throw Error(); }};
  const other = {...capture, logId:capture.logId.replace(/1$/, '2')};
  post(other);
  post(capture);
  context.processPendingWith_(() => fixture('dinner'), capture.logId);
  assert.equal(tables.Submissions[1][4], 'pending');
  assert.equal(tables.Submissions[2][4], 'processed');
  assert.equal(calls, 0);
  assert.equal(post({...request, logId:request.logId.replace(/1$/, '3'), extract:fixture('dinner')}).status, 'service_unavailable');
  assert.equal(calls, 1);
});

test('capture acknowledges the flushed transcript without waiting for Gemini or Logs', () => {
  const {post, context, tables} = setup();
  let calls = 0;
  context.callGemini = () => { calls++; throw Error(); };
  context.PropertiesService = {getScriptProperties() { throw Error('unavailable'); }};
  const receipt = post(capture);
  assert.equal(receipt.status, 'stored');
  assert.equal(receipt.logId, capture.logId);
  assert.equal(receipt.success, true);
  assert.equal(tables.Submissions[1][3], capture.rawText);
  assert.equal(tables.Submissions[1][4], 'pending');
  assert.deepEqual(post(capture), receipt);
  assert.equal(post({...capture,rawText:'different'}).status, 'conflict');
  assert.equal(calls, 0);
  assert.equal(tables.Logs.length, 1);
  context.processPendingSubmissions();
  assert.equal(calls, 1);
  assert.equal(tables.Submissions[1][4], 'parse_failed');
  assert.deepEqual(post(capture), receipt);
  assert.equal(tables.Submissions.length, 2);
});

test('failed flush never returns a stored receipt and replay recovers', () => {
  const {post, context, tables} = setup();
  context.SpreadsheetApp.flush = () => {throw Error();};
  assert.equal(post(capture).status, 'write_failed');
  context.SpreadsheetApp.flush = () => {};
  assert.equal(post(capture).status, 'stored');
  assert.equal(tables.Submissions.length, 2);
});

test('worker reads corrected text and original reference time; all event rows link to the submission', () => {
  const {post, context, tables} = setup();
  const receipt = post(capture);
  const corrected = 'Oatmeal and coffee then a walk';
  tables.Submissions[1][3] = corrected;
  let input;
  context.callGemini = (text, time, prompt) => { input = {text,time,prompt}; return fixture('breakfast'); };
  context.processPendingSubmissions();
  assert.equal(input.text, corrected);
  assert.match(input.time, /^2026-01-02 14:00:00/);
  assert.ok(input.prompt.includes(corrected));
  assert.equal(tables.Submissions[1][4], 'processed');
  assert.equal(tables.Logs.length, 4);
  for (const row of tables.Logs.slice(1)) assert.deepEqual(row.slice(5,7), [linkedText,capture.logId]);
  context.processPendingSubmissions();
  assert.equal(tables.Logs.length, 4);
  assert.equal(receipt.success, true);
});

test('scheduled processing uses only new capture rows and preserves reported times', () => {
  const {post, context, tables} = setup();
  const observations = ['sleep','tea','soccer','medication'];
  for (const name of observations) {
    const logId = capture.logId.replace(/1$/, String(observations.indexOf(name) + 1));
    assert.equal(post({...capture, logId, rawText:name}).status, 'stored');
  }
  context.callGemini = name => fixture(name);
  context.processPendingSubmissions();
  const rows = tables.Logs.slice(1);
  assert.deepEqual(rows.map(row => row[3]), ['sleep','beverage','exercise','food']);
  assert.deepEqual(rows.map(row => row[1]), ['08:00:00','09:30:00','10:30:00','14:00:00']);
  assert.equal(JSON.parse(rows[0][19]).timeInBedMin, 480);
  assert.equal(rows[2][14], 60);
  assert.equal(rows[3][16], 'non_meal');
});

test('a correction during extraction prevents stale writes and is picked up next time', () => {
  const {post, context, tables} = setup();
  post(capture);
  context.callGemini = () => { tables.Submissions[1][3] = 'Tea'; return fixture('dinner'); };
  context.processPendingSubmissions();
  assert.equal(tables.Logs.length,1);
  assert.equal(tables.Submissions[1][4],'pending');
  context.callGemini = () => fixture('tea');
  context.processPendingSubmissions();
  assert.equal(tables.Logs[1][3],'beverage');
});

test('worker resumes prepared writes without a second model call', () => {
  const {post, context, tables} = setup();
  post(capture);
  let calls = 0;
  context.callGemini = () => { calls++; return fixture('breakfast'); };
  tables.Logs.push = function(row) { delete this.push; this.push(row); throw Error('interrupted'); };
  context.processPendingSubmissions();
  assert.equal(tables.Submissions[1][4], 'prepared');
  context.processPendingSubmissions();
  assert.equal(tables.Submissions[1][4], 'processed');
  assert.equal(calls, 1);
  assert.equal(tables.Logs.length, 4);
  assert.equal(post(capture).status, 'stored');
});

test('a meal and coffee share an occasion before a separate walk and replay original provenance', () => {
  const {post, tables, context} = setup();
  context.callGemini = () => fixture('breakfast');
  const result = post(multi);
  assert.equal(result.success, true);
  assert.equal(result.events.length, 3);
  assert.equal(new Set(result.events.map(e => e.occasionId)).size, 2);
  assert.equal(new Set(tables.Logs.slice(1).map(row => row[7])).size, 3);
  assert.equal(tables.Logs[3][3], 'exercise');
  const metadata = tables.Submissions[1].slice(6);
  assert.deepEqual(metadata.slice(0,4), [3,'2.2.0',2,context.MODEL_NAME]);
  assert.ok(Date.parse(metadata[4]));
  context.MODEL_NAME = 'changed';
  context.callGemini = () => { throw Error(); };
  assert.deepEqual(post(multi), result);
  assert.deepEqual(tables.Submissions[1].slice(6), metadata);
  assert.equal(post({...multi, capabilities: []}).status, 'conflict');
});

test('normalizes explicit measurements without treating time in bed as sleep', () => {
  const {post, context} = setup();
  const base = fixture('sandwich').events[0];
  delete base.items;
  const observation = (category, subcategory, details, extra) => ({...base, category, subcategory, details, ...extra});
  context.callGemini = () => ({events: [
    fixture('breakfast').events[0],
    observation('exercise','walking','Walk',{occasion:2, duration:{value:0.5,unit:'hours'}}),
    observation('sleep','night','Time in bed',{occasion:3, bedtime:'2026-01-01T23:00:00-08:00', wakeTime:'2026-01-02T06:30:00-08:00', time:'06:30:00', timeSource:'explicit', timePhrase:'6:30 am', precision:'minute'}),
    observation('weight','body_weight','Morning weight',{occasion:4, quantity:{value:150,unit:'lb'}}),
    observation('mood status','mood','Happy',{occasion:5}),
    observation('physical status','energy','Low energy',{occasion:5, quantity:{value:0,unit:'score',scaleMax:10}}),
    observation('general note','work','Working from home',{occasion:6}),
    observation('beverage','tea','Tea',{occasion:7})
  ]});
  const {events} = post(multi);
  assert.equal(events.length, 8);
  assert.equal(events[1].durationMin, 30);
  assert.equal(events[2].timeInBedMin, 450);
  assert.equal(events[2].durationMin, undefined);
  assert.equal(events[3].weightKg.toFixed(3), '68.039');
  assert.equal(events[3].quantity.unit, 'lb');
  assert.equal(events[4].quantity, null);
  assert.equal(events[5].quantity.value, 0);
  assert.equal(events[6].timeSource, 'default');
  assert.equal(events[7].quantity, null);
});

test('upgrades old headers without changing historical rows or replaying old requests', () => {
  const {post, tables, context} = setup();
  tables.Logs[0].push('Log ID');
  const historical = ['2026-01-01','23:15:00','Thursday','food','apple','apple',request.logId];
  tables.Logs.push(historical.slice());
  const saved = {success:true,logId:request.logId,events:[event],message:'Recorded'};
  tables.Submissions = [['Log ID','Logged At','Time Zone','Verbatim Text','Status','Result'],
    [request.logId,request.loggedAt,request.timeZone,request.rawText,'processed',JSON.stringify(saved)]];
  assert.deepEqual(post(), saved);
  context.callGemini = () => fixture('dinner');
  assert.equal(post({...multi,logId:multi.logId.replace(/1$/, '2')}).success, true);
  assert.deepEqual(tables.Logs[1],historical);
  assert.equal(tables.Submissions[1].length,6);
});

test('partial writes resume by event ID, not submission ID', () => {
  const {post, tables, context} = setup();
  context.callGemini = () => fixture('breakfast');
  tables.Logs.push = function(row) { delete this.push; this.push(row); throw Error('timeout'); };
  assert.equal(post(multi).status, 'write_failed');
  assert.equal(tables.Submissions[1][4], 'prepared');
  context.callGemini = () => { throw Error(); };
  assert.equal(post(multi).success, true);
  assert.deepEqual(tables.Logs.slice(1).map(r => r[7]), [1,2,3].map(i => multi.logId + ':e' + i));
});

test('composite dish prompt demonstrates distinct ingredients matching the sandwich fixture', () => {
  const {context} = setup();
  const prompt = context.extractionPrompt({...multi, rawText: 'I had a ham and cheese sandwich.'});
  const example = prompt.match(/^Example food fields .*?: (\{.*\})\.$/m);
  assert.ok(example);
  assert.deepEqual(JSON.parse(example[1]).items, fixture('sandwich').events[0].items);
});

test('inference stays separate; invalid second event rejects the whole batch', () => {
  const {post, tables, context} = setup();
  const parsed = fixture('sandwich');
  const food = parsed.events[0];
  context.callGemini = () => parsed;
  food.items[2].quantity = {value: 2, unit: 'slices'};
  assert.equal(post(multi).status, 'parse_failed');
  food.items[2].quantity = null;
  parsed.events.push({...food, date: '2026-02-30'});
  assert.equal(post(multi).status, 'parse_failed');
  assert.equal(tables.Logs.length, 1);
  parsed.events.pop();
  assert.equal(post(multi).success, true);
  assert.equal(JSON.parse(tables.Logs[1][19]).items[2].source, 'inferred');
  assert.equal(tables.Logs[1][16], 'processed_meat, dairy');
});

test('sleep and weight accept missing timePhrase but still validate event times', () => {
  const {post, context, tables} = setup();
  const parsed = fixture('sleep-weight');
  const sleep = parsed.events[0];
  context.callGemini = () => parsed;
  for (const patch of [{date:'2026-02-30'}, {time:null}, {timeSource:null}, {precision:null}]) {
    parsed.events[0] = {...sleep, ...patch};
    assert.equal(post(multi).status, 'parse_failed');
    assert.equal(tables.Logs.length, 1);
  }
  for (const timePhrase of [null, '', '  ']) {
    assert.equal(context.normalizeEvent({...sleep, timePhrase}, multi, 0).timePhrase, undefined);
  }
  parsed.events[0] = sleep;
  const result = post(multi);
  assert.equal(result.success, true);
  assert.equal(result.events[0].timeInBedMin, 450);
  assert.equal(result.events[0].timePhrase, undefined);
  assert.equal(result.events[1].timePhrase, '7 AM today');
  assert.deepEqual(post(multi), result);
  assert.equal(tables.Logs.length, 3);
  assert.equal(tables.Submissions.length, 2);
});

test('a broad morning observation never saves a guessed clock', () => {
  for (const time of [undefined, null, '', 'null', 'morning', '08:00:00']) {
    const {post, context, tables} = setup();
    const data = {...multi, rawText: 'I skipped breakfast this morning. An hour ago I drank tea.'};
    const parsed = fixture('breakfast');
    parsed.events.pop();
    parsed.events[0] = {...fixture('dinner').events[0], subcategory:'breakfast', details:'Skipped breakfast', tags:['skipped'], timePhrase:'this morning', precision:'part_of_day', date:'2026-01-02'};
    Object.assign(parsed.events[1], {occasion:2, subcategory:'tea', details:'Tea', time:'13:00:00',timePhrase:'an hour ago',timeSource:'relative'});
    if (time === undefined) delete parsed.events[0].time;
    else parsed.events[0].time = time;
    context.callGemini = () => parsed;
    const result = post(data);
    assert.equal(result.success, true);
    const [skipped, taken] = result.events;
    assert.deepEqual(skipped.tags, ['skipped']);
    assert.equal(skipped.time, null);
    assert.equal(skipped.precision, 'part_of_day');
    assert.equal(skipped.timePhrase, 'this morning');
    assert.equal(taken.time, '13:00:00');
    assert.equal(tables.Logs[1][1], '');
    assert.equal(tables.Logs[2][1], '13:00:00');
    assert.deepEqual(post(data), result);
    assert.equal(tables.Logs.length, 3);
  }
});

test('non-meal intake stays one food record without invented amounts or exercise fields', () => {
  for (const intensity of ['unknown', 'light', 'moderate', 'vigorous', null]) {
    const {post, context, tables} = setup();
    const parsed = fixture('medication');
    parsed.events[0].intensity = intensity;
    context.callGemini = () => parsed;
    const result = post(multi);
    assert.equal(result.success, true);
    assert.equal(result.events[0].intensity, undefined);
    assert.equal(result.events[0].category, 'food');
    assert.deepEqual(result.events[0].items[0].quantity, {value:4, unit:'g'});
    assert.equal(result.events[0].items[1].quantity, null);
    assert.equal(tables.Logs[1][15], '');
    assert.equal(tables.Logs[1][16], 'non_meal');
    assert.deepEqual(post(multi), result);
    assert.equal(tables.Logs.length, 2);
  }
});

test('exercise intensity is still validated and stored', () => {
  const {post, context, tables} = setup();
  const parsed = fixture('dinner');
  const exercise = parsed.events[0];
  Object.assign(exercise, {category:'exercise', subcategory:'walking', details:'Walk', intensity:'invalid'});
  context.callGemini = () => parsed;
  assert.equal(post(multi).status, 'parse_failed');
  assert.equal(tables.Logs.length, 1);
  exercise.intensity = 'moderate';
  assert.equal(post(multi).success, true);
  assert.equal(tables.Logs[1][15], 'moderate');
});

test('multi-event warnings identify the rejected field without revealing model data and retry safely', () => {
  const {post, tables, context} = setup();
  const warnings = [];
  context.console = {warn: message => warnings.push(message)};
  for (const [patch, field] of [
    [{category:'medication'}, 'category'], [{category:'supplement'}, 'category'], [{quantity:{value:5}}, 'quantity.unit'],
    [{timePhrase:42}, 'timePhrase'], [{time:'25:00:00'}, 'invalid clock format'],
    [{time:null}, 'missing clock for stated precision'], [{precision:'part_of_day',time:{}}, 'non-clock time type'], [{privateName:true}, 'unexpected field']
  ]) {
    const parsed = fixture('breakfast');
    Object.assign(parsed.events[1], patch);
    context.callGemini = () => parsed;
    assert.equal(post(multi).status, 'parse_failed');
    assert.equal(warnings.pop(), `Extraction failed: event 2: ${field}`);
    assert.equal(tables.Logs.length, 1);
  }
  context.callGemini = () => fixture('breakfast');
  assert.equal(post(multi).success, true);
  assert.equal(tables.Submissions.length, 2);
  assert.equal(tables.Logs.length, 4);
});

test('a reported dinner with no ingredient list survives validation and replay', () => {
  for (const items of [[], null, undefined]) {
    const {post, context, tables} = setup();
    const data = {...multi, rawText: 'I had dinner yesterday.'};
    const parsed = fixture('dinner');
    if (items !== undefined) parsed.events[0].items = items;
    context.callGemini = () => parsed;
    const result = post(data);
    assert.equal(result.success, true);
    assert.equal(result.events[0].items, undefined);
    assert.deepEqual(tables.Logs[1].slice(0, 2), ['2026-01-01', '']);
    assert.equal(tables.Logs[1][16], '');
    assert.deepEqual(post(data), result);
    assert.equal(tables.Logs.length, 2);
  }
});

test('malformed lists and ingredients on skipped meals still fail before writes', () => {
  const {post, context, tables} = setup();
  for (const patch of [{items:'none'}, {items:[null]}, {items:[{}]},
    {items:fixture('sandwich').events[0].items, tags:['skipped']},
    {category:'general note', subcategory:'other', items:[]}]) {
    const parsed = fixture('dinner');
    Object.assign(parsed.events[0], patch);
    context.callGemini = () => parsed;
    assert.equal(post(multi).status, 'parse_failed');
    assert.equal(tables.Logs.length, 1);
  }
});

test('date-only dinner stays blank and new single-event rows use the same lookup', () => {
  const {post, tables, context} = setup();
  assert.equal(post().success, true);
  assert.equal(tables.Logs[1][5], linkedText);
  context.callGemini = () => fixture('dinner');
  assert.match(post({...multi, logId: multi.logId.replace(/1$/, '2')}).message, /time unknown/);
  assert.equal(tables.Logs[2][1], '');
});
