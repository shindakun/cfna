import { defineConfig, devices } from '@playwright/test';

// CFNA_E2E_PORT selects another port, for a second work copy on one machine.
const PORT = Number(process.env.CFNA_E2E_PORT ?? 4173);
const isCI = Boolean(process.env.CI);
// CFNA_SOFTWARE_GL=1 draws WebGL in software, as a CI machine with no GPU does.
const softwareGl = process.env.CFNA_SOFTWARE_GL === '1';

// The tests run against the built app. Run `npm run build` first.
export default defineConfig({
  testDir: './tests/e2e',
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}/cfna/`,
    // Use full Chromium. The headless shell clips the canvas below the opaque top bar.
    channel: 'chromium',
    launchOptions: { args: softwareGl ? ['--use-angle=swiftshader', '--disable-gpu'] : [] },
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'phone',
      use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: {
    command: `npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/cfna/`,
    reuseExistingServer: false,
  },
});
