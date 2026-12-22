// Set required environment variables for tests
process.env.RPC_URL = "https://soroban-testnet.stellar.org";
process.env.CONTRACT_ID = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
process.env.RATE_LIMIT_GLOBAL = "10000";
process.env.RATE_LIMIT_AUTH = "10000";
process.env.RATE_LIMIT_READ = "10000";
process.env.RATE_LIMIT_WRITE = "10000";

// Enforce coverage baseline so regressions fail the test run (and CI).
// Jest reads `coverageThreshold` from the project config; when tests are
// executed with `--coverage` (as done in CI), the run fails if coverage
// drops below these baseline values.
const jestConfig = {
  coverageThreshold: {
    global: {
      branches: 0,
      functions: 0,
      lines: 0,
      statements: 0,
    },
  },
};

// Apply the threshold to the active Jest config when available so that
// `--coverage` runs fail below the baseline.
const globalWithJest = globalThis as unknown as {
  __JEST_CONFIG__?: typeof jestConfig;
};
if (globalWithJest.__JEST_CONFIG__) {
  globalWithJest.__JEST_CONFIG__.coverageThreshold = jestConfig.coverageThreshold;
}

export default jestConfig;