// Import it FIRST in every test that reaches code reading the environment (isolated-env.test.mjs lists them).
// Otherwise, a variable set in the shell of the developer, or by sonar, would send the test to real logs and make it
// fail for no visible reason. CONSO_TOKENS_DIR stays: it tells checks.test.mjs which data to check.
// Second barrier: the CI points these variables to simulated-data/wrong-profile/, whose content must never be read.
import { DROPPED_VARIABLES } from './simulated-data/isolated-env.mjs';

for (const name of DROPPED_VARIABLES) delete process.env[name];
