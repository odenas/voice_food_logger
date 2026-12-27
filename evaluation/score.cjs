const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const cases = require('./cases.cjs');

const text = s => typeof s === 'string' && s.trim().length > 0;
const quantity = q => q === null || (Number.isFinite(q?.value) && text(q.unit));
function validEvent(e) {
  return Number.isSafeInteger(e?.occasion) && e.occasion > 0 &&
    [e.category, e.subcategory, e.details, e.date, e.precision, e.timeSource].every(text) &&
    (e.time === null || text(e.time)) && quantity(e.quantity) &&
    (e.tags === undefined || (Array.isArray(e.tags) && e.tags.every(text))) &&
    (e.items === undefined || (Array.isArray(e.items) && e.items.every(i =>
      text(i?.name) && text(i.source) && Array.isArray(i.groups) && quantity(i.quantity))));
}

function scoreCase(fixture, output) {
  const events = output?.events;
  const valid = output?.success !== false && Array.isArray(events) && events.length > 0 && events.every(validEvent);
  const status = valid ? 'scored' : output === undefined ? 'missing' : 'invalid';
  const checks = fixture.checks(valid ? events : []);
  const failed = Object.keys(checks).filter(key => !valid || !checks[key]);
  const total = Object.keys(checks).length;
  const passed = total - failed.length;
  return {id: fixture.id, status, passed, total, score: passed / total, failed};
}

function evaluate(outputs) {
  const results = cases.map(c => scoreCase(c, outputs[c.id]));
  const sum = field => results.reduce((n, r) => n + r[field], 0);
  const passed = sum('passed'), total = sum('total');
  return {results, aggregate: {passed, total, score: passed / total,
    scoredCases: results.filter(r => r.status === 'scored').length, totalCases: results.length}};
}

function readOutputs(directory) {
  const outputs = {};
  for (const {id} of cases) {
    try {
      outputs[id] = JSON.parse(readFileSync(join(directory, `${id}.json`), 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') outputs[id] = null;
    }
  }
  return outputs;
}

module.exports = {scoreCase, evaluate, readOutputs};
if (require.main === module) {
  if (!process.argv[2]) {
    console.error('Usage: node evaluation/score.cjs <directory containing CASE_ID.json files>');
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify(evaluate(readOutputs(process.argv[2])), null, 2));
  }
}
