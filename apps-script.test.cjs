const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const request = { schemaVersion: 2, logId: '00000000-0000-4000-8000-000000000001', rawText: 'apple an hour ago', loggedAt: '2026-01-02T00:15:00-08:00', timeZone: 'America/Los_Angeles' };
const event = { category: 'food', details: 'apple', timestamp: '2026-01-01 23:15:00' };
const headers = ['Date', 'Time', 'Day', 'Category', 'Details', 'Verbatim Text'];

function setup() {
  const tables = { Logs: [headers.slice()] };
  function sheet(name) {
    const rows = tables[name];
    return {
      getLastRow: () => rows.length,
      getLastColumn: () => Math.max(...rows.map(row => row.length)),
      appendRow: row => rows.push(Array.from(row, value => value.replace(/^'/, ''))),
      getRange(r, c, n = 1, width = 1) {
        return {
          getValues: () => rows.slice(r - 1, r - 1 + n).map(row => Array.from({length: width}, (_, i) => row[c - 1 + i] ?? '')),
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
    LockService: {getScriptLock: () => ({waitLock() {}, releaseLock() {}})},
    Utilities: {formatDate: (d, zone) => d.toLocaleString('sv-SE', {timeZone: zone})},
    ContentService: { MimeType: {JSON: 'json', TEXT: 'text'}, createTextOutput: text => ({setMimeType: type => type === 'json' ? JSON.parse(text) : text}) }
  });
  vm.runInContext(fs.readFileSync(`${__dirname}/apps-script/Code.js`, 'utf8'), context);
  context.callGemini = () => event;
  return {tables, context, post: (data = request) => context.doPost({postData: {contents: JSON.stringify(data)}})};
}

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
