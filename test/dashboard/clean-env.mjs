// Import it FIRST in every test that starts a dashboard script or reads a source: a variable set in the shell of the
// developer (or by sonar) would otherwise send the test to real logs, and make it fail for no visible reason.
// The CI sets these variables to a wrong place on purpose: a test that forgets this import fails there.
import { DROPPED_VARIABLES } from './simulated-data/isolated-env.mjs';

for (const name of DROPPED_VARIABLES) delete process.env[name];
