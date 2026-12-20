import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { account, identity, openCook, savedRecipe, test, typeToCook, writeHeaders } from "./fixtures";

function microphoneWave() {
  const rate = 48_000;
  const bytesPerSample = 2;
  const samples = rate * 2;
  const wave = Buffer.alloc(44 + samples * bytesPerSample);
  wave.write("RIFF", 0);
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write("WAVEfmt ", 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24);
  wave.writeUInt32LE(rate * bytesPerSample, 28);
  wave.writeUInt16LE(bytesPerSample, 32);
  wave.writeUInt16LE(16, 34);
  wave.write("data", 36);
  wave.writeUInt32LE(samples * bytesPerSample, 40);
  for (let index = rate * 0.4; index < rate; index++) {
    const time = index / rate;
    const voiced = Math.sin(2 * Math.PI * 183 * time) + 0.4 * Math.sin(2 * Math.PI * 366 * time);
    wave.writeInt16LE(Math.round(9_000 * voiced), 44 + index * bytesPerSample);
  }
  return wave;
}

test("browser microphone frames reach scripted recognition and drive dictation", async ({ baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "The audio transport is shared across viewports.");
  const directory = await mkdtemp(join(tmpdir(), "cooking-mic-"));
  const microphone = join(directory, "utterance.wav");
  await writeFile(microphone, microphoneWave());
  const browser = await chromium.launch({ args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    `--use-file-for-fake-audio-capture=${microphone}`,
  ] });
  try {
    const context = await browser.newContext({ baseURL, permissions: ["microphone"] });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await account(page.request, true);
    await page.goto("/recipes/new");
    await expect(page).toHaveURL(/\/drafts\/\d+$/);
    const queued = await page.request.post("/api/dev/voice-script", {
      headers: writeHeaders,
      data: { phrases: ["Hey Chef, add two cloves of garlic"] },
    });
    expect(queued.ok()).toBeTruthy();
    await page.getByRole("button", { name: "Start listening" }).click();
    await expect(page.getByRole("button", { name: "Stop listening" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Edit ingredient 1.*2.*garlic/i })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Stop listening" }).click();
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("cooking by typing still works when microphone permission is denied", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException("Denied by test", "NotAllowedError");
    };
  });
  await account(page.request, true);
  const recipe = await savedRecipe(page.request);
  await openCook(page, recipe.id);
  await page.getByRole("button", { name: "Turn microphone on" }).click();
  await expect(page.getByRole("alert")).toContainText("Microphone permission was denied");
  await typeToCook(page, "start cooking");
  await expect(page.getByRole("group", { name: "Step controls" })).toBeVisible();
});

test("Hey Chef gates speech and navigates from home through shopping to cooking", async ({ baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "The same microphone transport is used on all screen sizes.");
  const directory = await mkdtemp(join(tmpdir(), "cooking-home-mic-"));
  const microphone = join(directory, "utterance.wav");
  await writeFile(microphone, microphoneWave());
  const browser = await chromium.launch({ args: [
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
    `--use-file-for-fake-audio-capture=${microphone}`,
  ] });
  try {
    const context = await browser.newContext({ baseURL, permissions: ["microphone"], viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await account(page.request, true);
    const queued = await page.request.post("/api/dev/voice-script", {
      headers: writeHeaders, data: { phrases: [
        "find me a recipe for jeera rice", "Hey Chef", "open pantry", "Hey Chef, open shopping list",
        "Hey Chef, add tomatoes to my shopping list", "Hey Chef, focus Add an item", "Hey Chef, type lemons",
        "Hey Chef, press Enter", "Hey Chef, find me a recipe for jeera rice", "Hey Chef, click Start cooking",
      ] },
    });
    expect(queued.ok()).toBeTruthy();
    await page.goto("/");
    await expect(page.getByRole("textbox", { name: "Type to the assistant" })).toBeVisible();
    await page.getByRole("button", { name: "Turn microphone on", exact: true }).click();
    await expect(page).toHaveURL(/\/pantry$/, { timeout: 15_000 });
    await expect(page).toHaveURL(/\/shopping$/);
    await expect(page.getByText("tomatoes", { exact: true })).toBeVisible();
    await expect(page.getByText("lemons", { exact: true })).toBeVisible({ timeout: 12_000 });
    await expect(page).toHaveURL(/\/cook\/\d+$/);
    await expect(page.getByRole("heading", { name: "Jeera Rice" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Step controls" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Turn microphone off", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Turn microphone off", exact: true }).click();
  } finally {
    await browser.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("guided setup accepts microphone answers and saves after confirmation", async ({ baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "Checks the onboarding controls at phone size and the shared audio transport.");
  const directory = await mkdtemp(join(tmpdir(), "cooking-setup-mic-"));
  const microphone = join(directory, "utterance.wav");
  await writeFile(microphone, microphoneWave());
  const browser = await chromium.launch({ args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    `--use-file-for-fake-audio-capture=${microphone}`,
  ] });
  try {
    const context = await browser.newContext({ baseURL, permissions: ["microphone"], viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const signUp = await page.request.post("/api/auth/signup", { headers: writeHeaders, data: identity() });
    expect(signUp.status()).toBe(201);
    await page.goto("/onboarding");
    await page.getByRole("link", { name: "Set up by talking or with guided questions" }).click();
    await page.getByRole("switch", { name: "Use voice" }).click();
    const queued = await page.request.post("/api/dev/voice-script", {
      headers: writeHeaders, data: { phrases: ["Hey Chef, Nisha", "Hey Chef, Sesame"] },
    });
    expect(queued.ok()).toBeTruthy();
    await page.getByRole("button", { name: "Set up by talking" }).click();
    const question = page.locator('p[aria-live="polite"]').filter({ hasText: /intolerances/i });
    await expect(question).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Type instead" }).click();
    await page.reload();
    await expect(question).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Display name" })).toHaveValue("Nisha");
    const pending = await page.request.get("/api/profile");
    expect(await pending.json()).toMatchObject({ onboarded: false, allergies: [] });
    for (const next of [/follow any diets/i, /foods do you dislike/i, /cooking do you like/i, /in your pantry/i, /how many people/i, /Shall I save this\?/i]) {
      await page.getByRole("button", { name: "Skip", exact: true }).click();
      await expect(page.locator('p[aria-live="polite"]').filter({ hasText: next })).toBeVisible();
    }
    await page.getByRole("button", { name: "Yes, save my profile" }).click();
    await expect(page).toHaveURL(/\/$/);
    const saved = await page.request.get("/api/profile");
    expect(await saved.json()).toMatchObject({ display_name: "Nisha", allergies: ["Sesame"], onboarded: true });
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await rm(directory, { recursive: true, force: true });
  }
});
