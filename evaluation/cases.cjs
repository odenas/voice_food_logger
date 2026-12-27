const reference = {loggedAt: '2026-01-02T14:00:00-08:00', timeZone: 'America/Los_Angeles'};
const today = reference.loggedAt.slice(0, 10);
const find = (events, category, subtype) => events.find(e =>
  e.category === category && e.subcategory === subtype) || {};
const item = (event, name) => event.items?.find(i => i.name.trim().toLowerCase() === name);
const at = (e, time, precision = 'minute', source = 'explicit') =>
  e.date === today && e.time === time && e.precision === precision && e.timeSource === source;
const defaultTime = e => at(e, reference.loggedAt.slice(11, 19), 'second', 'default');

module.exports = [
  {
    id: 'breakfast',
    rawText: 'At 8 AM I had oatmeal with blueberries and coffee for breakfast. I also went for a walk.',
    checks(events) {
      const meal = find(events, 'food', 'breakfast');
      const coffee = find(events, 'beverage', 'coffee');
      const walk = find(events, 'exercise', 'walking');
      return {
        threeEvents: events.length === 3,
        breakfast: !!meal.category,
        oatmeal: item(meal, 'oatmeal')?.source === 'reported',
        blueberries: item(meal, 'blueberries')?.source === 'reported',
        breakfastTime: at(meal, '08:00:00', 'hour'),
        coffeeMentioned: !!coffee.category || !!item(meal, 'coffee') || /\bcoffee\b/i.test(meal.details),
        separateCoffee: !!coffee.category,
        coffeeTime: at(coffee, '08:00:00', 'hour'),
        sharedOccasion: !!meal.occasion && meal.occasion === coffee.occasion,
        walking: !!walk.category,
        independentWalk: !!meal.occasion && !!walk.occasion && walk.occasion !== meal.occasion,
        walkTime: defaultTime(walk)
      };
    }
  },
  {
    id: 'dinner', rawText: 'I had dinner yesterday.',
    checks(events) {
      const e = find(events, 'food', 'dinner');
      return {oneEvent: events.length === 1, dinner: !!e.category, yesterday: e.date === '2026-01-01',
        noClock: e.time === null, dateOnly: e.precision === 'date_only' && e.timeSource === 'relative',
        unspecifiedMeal: !!e.category && !e.items?.length && !e.tags?.includes('skipped')};
    }
  },
  {
    id: 'tea', rawText: 'I had tea at 9:30 AM.',
    checks(events) {
      const e = find(events, 'beverage', 'tea');
      return {oneEvent: events.length === 1, tea: !!e.category, teaTime: at(e, '09:30:00'), noAmount: e.quantity === null};
    }
  },
  {
    id: 'soccer', rawText: 'At 10:30 AM I played soccer for an hour.',
    checks(events) {
      const e = find(events, 'exercise', 'sport');
      return {oneEvent: events.length === 1, sport: !!e.category, soccer: /\bsoccer\b/i.test(e.details),
        startTime: at(e, '10:30:00'), hour: e.durationMin === 60};
    }
  },
  {
    id: 'nonmeal', rawText: 'I took 4 grams of creatine and a statin.',
    checks(events) {
      const e = find(events, 'food', 'other');
      const creatine = item(e, 'creatine');
      const statin = item(e, 'statin');
      return {
        oneEvent: events.length === 1, nonMeal: e.tags?.includes('non_meal'), defaultTime: defaultTime(e),
        noCombinedAmount: e.quantity === null, twoItems: e.items?.length === 2,
        creatine: creatine?.source === 'reported', statin: statin?.source === 'reported',
        fourGrams: creatine?.quantity?.value === 4 && /^(g|grams?)$/i.test(creatine.quantity.unit),
        noStatinDose: statin?.quantity === null
      };
    }
  },
  {
    id: 'bread', rawText: 'I had one slice of bread with',
    checks(events) {
      const e = find(events, 'food', 'other');
      const bread = item(e, 'bread');
      return {oneEvent: events.length === 1, bread: bread?.source === 'reported', defaultTime: defaultTime(e),
        oneSlice: bread?.quantity?.value === 1 && /^slices?$/i.test(bread.quantity.unit),
        onlyBreadItem: !!bread && e.items.length === 1, unspecifiedGrain: bread?.groups.length === 0};
    }
  }
].map(c => ({...reference, ...c}));
