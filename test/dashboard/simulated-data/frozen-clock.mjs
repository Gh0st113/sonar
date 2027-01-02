// Preloaded (`node --import`) so that "now" never moves: without it, the simulated data, and what the checks see of it,
// would differ from one day to the next. Explicit dates stay normal.
const Real = Date;
const instant = Real.parse('2026-12-20T12:00:00.000Z');
globalThis.Date = class extends Real {
  constructor(...args) { super(...(args.length ? args : [instant])); }
  static now() { return instant; }
};
