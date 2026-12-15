import { expect } from "@playwright/test";
import { account, identity, savedRecipe, test, writeHeaders } from "./fixtures";

test("publish, discover, cook, comment and unpublish a community recipe", async ({ page, browser, baseURL }, testInfo) => {
  await account(page.request);
  const title = `Community Jeera Rice ${testInfo.project.name}`;
  const recipe = await savedRecipe(page.request, title);
  await page.request.patch(`/api/recipes/${recipe.id}`, { headers: writeHeaders, data: { notes: "Family secret" } });
  await page.goto(`/recipes/${recipe.id}`);
  await page.getByRole("link", { name: "Publish or update public recipe" }).click();
  await expect(page.getByRole("heading", { name: "Preview your public recipe" })).toBeVisible();
  await expect(page.getByText("Family secret")).toHaveCount(0);
  await page.getByRole("textbox", { name: "Tags" }).fill("quick meals, vegetarian");
  await page.getByRole("button", { name: "Publish recipe", exact: true }).click();
  await expect(page).toHaveURL(/\/community\/\d+$/);
  const postPath = new URL(page.url()).pathname;
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();

  const guest = await browser.newContext({ baseURL, viewport: page.viewportSize() ?? undefined });
  try {
    const reader = await guest.newPage();
    const errors: string[] = [];
    reader.on("pageerror", (error) => errors.push(error.message));
    await reader.goto("/community");
    await reader.getByRole("textbox", { name: "Search recipes" }).fill(title);
    await reader.getByRole("textbox", { name: "Filter by tag" }).fill("vegetarian");
    await reader.getByRole("button", { name: "Search", exact: true }).click();
    await reader.getByRole("link", { name: title, exact: true }).click();
    await expect(reader).toHaveURL(new RegExp(`${postPath}$`));
    await expect(reader.getByText("Family secret")).toHaveCount(0);
    await expect(reader.getByRole("button", { name: "Cook this" })).toHaveCount(0);

    const who = identity();
    expect((await guest.request.post("/api/auth/signup", { headers: writeHeaders, data: who })).ok()).toBeTruthy();
    await guest.request.post("/api/profile/onboarding", { headers: writeHeaders, data: { voice_consent: false } });
    await guest.request.post("/api/auth/signout", { headers: writeHeaders });
    await reader.getByRole("link", { name: "Sign in to cook or comment" }).click();
    await reader.getByLabel("Email").fill(who.email);
    await reader.getByLabel("Password", { exact: false }).filter({ visible: true }).first().fill(who.password);
    await reader.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(reader).toHaveURL(new RegExp(`${postPath}$`));

    await reader.goto("/ask?source=community");
    await expect(reader.getByRole("checkbox", { name: "Search Community Recipes" })).toBeChecked();
    await reader.getByRole("textbox", { name: "Your question" }).fill(`How long does ${title} simmer?`);
    await reader.getByRole("button", { name: "Ask", exact: true }).click();
    const source = reader.getByRole("link", { name: new RegExp(`^${title}, step`) });
    await expect(source).toHaveAttribute("href", `${postPath}#step-3`);
    await source.click();
    await expect(reader).toHaveURL(new RegExp(`${postPath}#step-3$`));

    await reader.getByRole("button", { name: "I made this", exact: true }).click();
    await expect(reader.getByRole("button", { name: "I made this", exact: true })).toHaveAttribute("aria-pressed", "true");
    await reader.getByRole("button", { name: "Liked it", exact: true }).click();
    await expect(reader.getByRole("button", { name: "Liked it", exact: true })).toHaveAttribute("aria-pressed", "true");
    await reader.getByRole("textbox", { name: "Leave a comment" }).fill("Worked well with toasted cumin.");
    await reader.getByRole("button", { name: "Post comment" }).click();
    await expect(reader.getByText("Worked well with toasted cumin.")).toBeVisible();
    await reader.getByRole("button", { name: "Edit comment" }).click();
    await reader.getByRole("dialog").getByRole("textbox", { name: "Comment" }).fill("Worked well with toasted cumin seeds.");
    await reader.getByRole("button", { name: "Save comment" }).click();
    await expect(reader.getByText("Worked well with toasted cumin seeds.")).toBeVisible();

    await reader.getByRole("button", { name: "Cook this" }).click();
    await expect(reader).toHaveURL(/\/cook\/\d+$/);
    await reader.getByRole("button", { name: "Start cooking", exact: true }).click();
    for (let step = 0; step < 2; step++) await reader.getByRole("button", { name: "Next", exact: true }).click();
    await reader.getByRole("button", { name: "Start timer for 12 minutes" }).click();
    await expect(reader.getByRole("timer")).toBeVisible();
    await reader.goto(postPath);
    await reader.getByRole("button", { name: "Save a copy" }).click();
    await expect(reader).toHaveURL(/\/recipes\/\d+$/);
    const copyPath = new URL(reader.url()).pathname;
    await expect(reader.getByRole("link", { name: /Community recipe by/ })).toBeVisible();

    await page.reload();
    await page.getByRole("button", { name: "Report comment" }).click();
    await page.getByLabel("Reason").selectOption("other");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByText("Report sent.")).toBeVisible();
    await page.getByRole("button", { name: "Unpublish", exact: true }).click();
    await page.getByRole("button", { name: "Unpublish recipe" }).click();
    await expect(page).toHaveURL(/\/community$/);
    await reader.goto(postPath);
    await expect(reader.getByRole("heading", { name: "Recipe unavailable" })).toBeVisible();
    await reader.goto(copyPath);
    await expect(reader.getByRole("heading", { name: title })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await guest.close();
  }
});
