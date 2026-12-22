import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

const root = fileURLToPath(new URL("../", import.meta.url));
const port = Number(process.env.COOKING_E2E_PORT ?? 8765);
const baseURL = `http://127.0.0.1:${port}`;
const testDatabase = join(tmpdir(), `cooking-e2e-${randomUUID()}.db`);

export default defineConfig({
  testDir: "e2e",
  outputDir: `test-results/${port}`,
  fullyParallel: true,
  workers: 2,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: "list",
  use: { baseURL, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "phone", use: { viewport: { width: 390, height: 844 } } },
    { name: "tablet", use: { viewport: { width: 820, height: 1180 } } },
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    cwd: root,
    command: `.venv\\Scripts\\python.exe -m cooking_web.app serve --mode scripted --port ${port}`,
    env: { WEB_DB: testDatabase, WEB_DATABASE_URL: "", WEB_STATIC_DIR: join(root, "web", "dist"), COOKIE_SECURE: "false" },
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
