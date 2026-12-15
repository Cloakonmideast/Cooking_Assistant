import { expect, type Page } from "@playwright/test";
import { account, openCook, savedRecipe, test, typeToCook, writeHeaders } from "./fixtures";

async function selectPanel(page: Page, name: string) {
  const tab = page.getByRole("tab", { name, exact: true });
  if (await tab.isVisible()) await tab.click();
}

async function activeCook(page: Page) {
  const response = await page.request.get("/api/cooks/active");
  expect(response.ok()).toBeTruthy();
  return (await response.json()).cook;
}

async function startTimer(page: Page, name: string, minutes: string) {
  await selectPanel(page, "Now");
  await page.getByRole("button", { name: "Timer", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Start a timer" });
  await dialog.getByRole("textbox", { name: "Name" }).fill(name);
  await dialog.getByRole("textbox", { name: "Minutes" }).fill(minutes);
  await dialog.getByRole("button", { name: "Start timer" }).click();
  await expect(dialog).toBeHidden();
}

test("prep, navigation, live changes, private copies, and finish", async ({ page }) => {
  await account(page.request);
  const original = await savedRecipe(page.request);
  await openCook(page, original.id);
  await page.getByRole("button", { name: "Mute assistant voice" }).click();
  await page.getByRole("checkbox", { name: /basmati rice/i }).check();
  await page.getByRole("button", { name: "Read ingredients aloud" }).click();
  await typeToCook(page, "next");
  await expect(page.getByRole("button", { name: "Start cooking" })).toBeVisible();
  expect((await activeCook(page)).step_index).toBe(-1);

  await page.getByRole("button", { name: "Walk me through prep" }).click();
  const prep = page.getByRole("checkbox", { name: /Rinse the basmati rice/i });
  await prep.click();
  await expect(prep).toBeChecked();
  await page.getByRole("button", { name: "Start cooking" }).click();
  const steps = page.getByRole("group", { name: "Step controls" });
  await expect(steps).toBeVisible();
  const next = steps.getByRole("button", { name: "Next", exact: true });
  await next.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await expect.poll(async () => (await activeCook(page)).step_index).toBe(1);
  await expect(steps.getByRole("button", { name: "Next", exact: true })).toBeVisible();
  await steps.getByRole("button", { name: "Repeat" }).click();
  await steps.getByRole("button", { name: "Back" }).click();
  await expect.poll(async () => (await activeCook(page)).step_index).toBe(0);

  await selectPanel(page, "Ingredients");
  await page.getByRole("button", { name: "Change ghee" }).click();
  const edit = page.getByRole("dialog");
  await edit.getByRole("tab", { name: "Swap" }).click();
  await edit.getByRole("textbox", { name: "Use instead of ghee" }).fill("olive oil");
  await edit.getByRole("button", { name: "Swap it" }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByRole("checkbox", { name: /olive oil/i })).toBeVisible();

  await page.getByRole("button", { name: "Add ingredient" }).click();
  await edit.getByRole("textbox", { name: "Ingredient" }).fill("2 cloves garlic");
  await edit.getByRole("button", { name: "Add it" }).click();
  await expect(page.getByRole("checkbox", { name: /garlic/i })).toBeVisible();
  await page.getByRole("button", { name: "Change garlic" }).click();
  await edit.getByRole("tab", { name: "Remove" }).click();
  await edit.getByRole("button", { name: "Remove it" }).click();
  await expect(page.getByRole("checkbox", { name: /garlic/i })).toHaveCount(0);

  await selectPanel(page, "Method");
  await page.getByRole("button", { name: "Edit step 1" }).click();
  await edit.getByRole("textbox", { name: "What to do" }).fill("Warm the olive oil gently and toast the cumin seeds.");
  await edit.getByRole("button", { name: "Save step" }).click();
  await expect.poll(async () => (await activeCook(page)).steps[0].text).toContain("Warm the olive oil");
  expect((await activeCook(page)).step_index).toBe(0);

  await selectPanel(page, "Changes");
  await page.getByRole("button", { name: "Save as my recipe" }).click();
  await edit.getByRole("textbox", { name: "Recipe title" }).fill("My olive oil rice");
  await edit.getByRole("button", { name: "Save recipe" }).dblclick();
  await expect(edit.getByRole("button", { name: "Open recipe" })).toBeVisible();
  await edit.press("Escape");
  const copy = await (await page.request.get("/api/recipes?q=olive")).json();
  expect(copy.recipes.filter((r: { title: string }) => r.title === "My olive oil rice")).toHaveLength(1);
  expect((await (await page.request.get(`/api/recipes/${original.id}`)).json()).recipe.ingredients[1].name).toBe("ghee");

  await page.reload();
  await expect(steps).toBeVisible();
  await expect.poll(async () => (await activeCook(page)).steps[0].text).toContain("Warm the olive oil");
  await next.click();
  await expect.poll(async () => (await activeCook(page)).step_index).toBe(1);
  await next.click();
  await steps.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("heading", { name: /is done/ })).toBeVisible();
});

test("server timers sync across tabs, survive reload, and stay private", async ({ page, context, browser }) => {
  await context.addInitScript(() => {
    const create = AudioContext.prototype.createOscillator;
    const counts = { started: 0 };
    Object.defineProperty(window, "timerAudioCounts", { value: counts });
    AudioContext.prototype.createOscillator = function () {
      const oscillator = create.call(this);
      const start = oscillator.start.bind(oscillator);
      oscillator.start = (...args) => {
        counts.started++;
        start(...args);
      };
      return oscillator;
    };
  });
  await account(page.request);
  const recipe = await savedRecipe(page.request);
  await openCook(page, recipe.id);
  const cookUrl = page.url();
  await page.getByRole("button", { name: "Start cooking" }).click();
  await expect(page.getByRole("group", { name: "Step controls" })).toBeVisible();
  await startTimer(page, "Rice pot", "5");
  await startTimer(page, "Garlic pan", "5");
  const secondTab = await context.newPage();
  await secondTab.goto(cookUrl);
  await selectPanel(secondTab, "Now");
  const secondRice = secondTab.getByRole("button", { name: "Pause Rice pot timer" });
  await expect(secondRice).toBeVisible();
  await secondRice.click();
  await expect(page.getByRole("button", { name: "Resume Rice pot timer" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("group", { name: "Step controls" })).toBeVisible();
  await selectPanel(page, "Now");
  await page.getByRole("button", { name: "Resume Rice pot timer" }).click();
  await expect(secondRice).toBeVisible();
  await page.getByRole("button", { name: /Add.*Rice pot timer/i }).click();
  await expect.poll(async () => {
    const timers = await (await page.request.get("/api/timers")).json();
    const rice = timers.timers.find((t: { name: string }) => t.name === "rice pot");
    return (rice?.deadline ?? 0) - Date.now();
  }).toBeGreaterThan(320_000);
  await page.getByRole("button", { name: "Cancel Garlic pan timer" }).click();
  await expect(secondTab.getByRole("button", { name: "Pause Garlic pan timer" })).toHaveCount(0);

  await startTimer(page, "Quick pan", "0.04");
  const dismissQuick = page.getByRole("button", { name: "Done, dismiss Quick pan timer" });
  const secondDismissQuick = secondTab.getByRole("button", { name: "Done, dismiss Quick pan timer" });
  await expect(dismissQuick).toHaveCount(1);
  await expect(secondDismissQuick).toHaveCount(1);
  const oscillatorCount = (tab: Page) => tab.evaluate(() =>
    (window as Window & { timerAudioCounts: { started: number } }).timerAudioCounts.started);
  await expect.poll(async () => (await oscillatorCount(page)) + (await oscillatorCount(secondTab))).toBe(4);
  await dismissQuick.click();
  await expect(secondDismissQuick).toHaveCount(0);

  const other = await browser.newContext({ baseURL: new URL(cookUrl).origin });
  try {
    await account(other.request);
    expect((await other.request.get(cookUrl.replace(/\/cook\//, "/api/cooks/"))).status()).toBe(404);
    expect((await other.request.get(new URL(`/api/recipes/${recipe.id}`, cookUrl).href)).status()).toBe(404);
    expect((await (await other.request.get(new URL("/api/timers", cookUrl).href)).json()).timers).toEqual([]);
  } finally {
    await other.close();
  }

  await startTimer(page, "Away pan", "0.06");
  await Promise.all([page.goto("about:blank"), secondTab.close()]);
  await expect.poll(async () => {
    const response = await context.request.get(new URL("/api/timers", cookUrl).href);
    const current = (await response.json()).timers;
    return current.find((t: { name: string }) => t.name === "away pan")?.state;
  }).toBe("fired");
  await page.goto(cookUrl);
  await expect(page.getByText("Finished while you were away")).toBeVisible();
  await expect(page.getByRole("button", { name: "Done, dismiss Away pan timer" })).toHaveCount(1);
});

test("a generated recipe can be edited, discarded, and saved as a private variant", async ({ page }) => {
  await account(page.request);
  await page.goto("/");
  await page.getByRole("textbox", { name: "What do you want to cook?" }).fill("jeera rice");
  await page.getByRole("button", { name: /write.*recipe/i }).click();
  await expect(page).toHaveURL(/\/cook\/\d+$/);
  await page.getByRole("button", { name: "Start cooking" }).click();
  await typeToCook(page, "use olive oil instead of ghee");
  await expect.poll(async () => (await activeCook(page)).ingredients.some((i: { name: string }) => i.name === "olive oil")).toBe(true);

  await selectPanel(page, "Changes");
  await page.getByRole("button", { name: "Discard changes" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Discard changes" }).click();
  await expect.poll(async () => (await activeCook(page)).ingredients.some((i: { name: string }) => i.name === "ghee")).toBe(true);

  await typeToCook(page, "use olive oil instead of ghee");
  await expect.poll(async () => (await activeCook(page)).ingredients.some((i: { name: string }) => i.name === "olive oil")).toBe(true);
  const url = new URL(page.url());
  const saveUrl = url.pathname.replace("/cook/", "/api/cooks/") + "/save";
  const payload = { headers: writeHeaders, data: { title: "My generated rice" } };
  const responses = await Promise.all([page.request.post(saveUrl, payload), page.request.post(saveUrl, payload)]);
  const copies = await Promise.all(responses.map((r) => r.json()));
  expect(copies[0].recipe_id).toBeTruthy();
  expect(copies[1].recipe_id).toBe(copies[0].recipe_id);
});
