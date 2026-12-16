const { defineConfig } = require('@playwright/test');
const base = require('./playwright.config.cjs');

module.exports = defineConfig({
    ...base,
    testDir: './tests/stress',
    timeout: 180000,
    workers: 1,
    retries: 0,
    outputDir: 'stress-results',
    expect: {
        timeout: 30000
    }
});
