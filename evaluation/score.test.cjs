const test = require('node:test');
const assert = require('node:assert/strict');
const {mkdtempSync, writeFileSync, rmSync} = require('node:fs');
const {join} = require('node:path');
const {evaluate, readOutputs} = require('./score.cjs');

const breakfast = require('../plans/examples/breakfast.json');
const tea = require('../plans/examples/tea.json');
const nonmeal = require('../plans/examples/medication.json');
const soccer = require('../plans/examples/soccer.json');
const result = (id, events) => evaluate({[id]: {events}}).results.find(r => r.id === id);

test('synthetic examples with normalized duration pass all checks', () => {
  const report = evaluate({breakfast, tea, nonmeal,
    dinner: require('../plans/examples/dinner.json'),
    soccer: {events: [{...soccer.events[0], durationMin: 60}]},
    bread: {events: [{...nonmeal.events[0], details: 'One slice of bread', tags: [],
      items: [{name: 'bread', source: 'reported', quantity: {value: 1, unit: 'slice'}, groups: []}]}]}
  });
  assert.equal(report.aggregate.scoredCases, 6);
  for (const r of report.results) assert.deepEqual(r.failed, []);
  assert.equal(report.aggregate.score, 1);
});

test('merged coffee earns mention but not separate beverage credit', () => {
  const [meal, , walk] = breakfast.events;
  const r = result('breakfast', [{...meal, details: 'Oatmeal, blueberries and coffee'}, walk]);
  assert.ok(r.score > 0 && r.score < 1);
  assert.deepEqual(r.failed, ['threeEvents', 'separateCoffee', 'coffeeTime', 'sharedOccasion']);
  assert.ok(result('breakfast', [meal, walk]).failed.includes('coffeeMentioned'));
});

test('duplicate coffee cannot substitute for walking or earn repeated points', () => {
  const [meal, coffee] = breakfast.events;
  const r = result('breakfast', [meal, coffee, coffee]);
  assert.deepEqual(r.failed, ['walking', 'independentWalk', 'walkTime']);
  assert.equal(result('breakfast', [meal, coffee, coffee, coffee]).passed, r.passed - 1);
});

test('malformed, missing and failed outputs count against aggregate without blocking tea', t => {
  const dir = mkdtempSync(join(__dirname, 'test-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  writeFileSync(join(dir, 'breakfast.json'), '{');
  writeFileSync(join(dir, 'tea.json'), JSON.stringify(tea));
  const report = evaluate({...readOutputs(dir), soccer: {events: [null]},
    nonmeal: {...nonmeal, success: false}, bread: {events: []}});
  assert.deepEqual(report.results.map(r => r.status), ['invalid', 'missing', 'scored', 'invalid', 'invalid', 'invalid']);
  assert.equal(report.aggregate.passed, report.results[2].total);
  assert.equal(report.aggregate.total, report.results.reduce((n, r) => n + r.total, 0));
});
