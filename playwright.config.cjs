const { defineConfig } = require('@playwright/test');

const localBrowser = process.env.LEC_CHROMIUM;

module.exports = defineConfig({
    testDir: 'tests/browser',
    workers: 1,
    reporter: 'list',

    outputDir: 'test-results',

    use: {
        baseURL: 'http://127.0.0.1:8312',
        browserName: 'chromium',
        serviceWorkers: 'block',

        screenshot: 'only-on-failure',
        trace: 'retain-on-failure',

        launchOptions: localBrowser ? {
            executablePath: localBrowser,
            args: JSON.parse(
                process.env.LEC_CHROMIUM_ARGS || '[]'
            )
        } : {}
    },

    webServer: {
        command: 'node scripts/serve.cjs --test',
        url: 'http://127.0.0.1:8312',
        reuseExistingServer: false,

        env: {
            LEC_PORT: '8312'
        }
    }
});