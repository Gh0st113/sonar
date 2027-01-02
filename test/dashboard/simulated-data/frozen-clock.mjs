// Preloaded (`node --import`, see `frozenEnv` in isolated-env.mjs) so that "now" never moves: without it, the simulated
// data, and what the checks see of it, would differ from one day to the next. Explicit dates stay normal.
const Real = Date;
const instant = Real.parse(process.env.SIMULATED_NOW);
if (Number.isNaN(instant)) throw new Error(`SIMULATED_NOW is not a date: ${process.env.SIMULATED_NOW}`);
globalThis.Date = class extends Real {
  constructor(...args) { super(...(args.length ? args : [instant])); }
  static now() { return instant; }
};
