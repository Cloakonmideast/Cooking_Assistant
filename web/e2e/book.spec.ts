import { expect, type Page } from "@playwright/test";
import { account, identity, savedRecipe, test, writeHeaders } from "./fixtures";

async function builderCommand(page: Page, phrase: string) {
  await page.getByRole("textbox", { name: "Tell it what to change" }).fill(phrase);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Tell it what to change" })).toBeEnabled();
}

test("sign up, save a profile with the keyboard, and sign back in", async ({ page }) => {
  const credentials = identity();
  await page.goto("/signup");
  await page.getByRole("textbox", { name: "Your name" }).fill(credentials.display_name);
  await page.getByRole("textbox", { name: "Email" }).fill(credentials.email);
  await page.getByLabel(/^Password/).fill(credentials.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  const allergy = page.getByPlaceholder("e.g. peanuts");
  await allergy.fill("Peanuts");
  await allergy.press("Enter");
  await page.getByRole("button", { name: "Finish setup" }).press("Enter");
  await expect(page.getByRole("heading", { name: /What are we cooking, Asha/ })).toBeVisible();
  await page.goto("/profile");
  await expect(page.getByRole("button", { name: /Remove peanuts/i })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/signin$/);
  await page.getByRole("textbox", { name: "Email" }).fill(credentials.email);
  await page.getByLabel(/^Password/).fill(credentials.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByRole("button", { name: /Remove peanuts/i })).toBeVisible();
});

test("build, correct, recover and save a dictated recipe", async ({ page }) => {
  await account(page.request);
  await page.goto("/recipes/new");
  await expect(page).toHaveURL(/\/drafts\/\d+$/);
  await page.getByRole("textbox", { name: "Title" }).fill("Garlic Rice Notes");
  await page.getByRole("textbox", { name: "Title" }).press("Tab");
  await page.getByRole("button", { name: "Increase servings" }).click();
  await builderCommand(page, "add two cloves of garlic");
  await expect(page.getByRole("button", { name: /Edit ingredient 1.*garlic/i })).toBeVisible();
  await builderCommand(page, "change that to one");
  await expect(page.getByRole("button", { name: /Edit ingredient 1.*1.*garlic/i })).toBeVisible();
  await builderCommand(page, "read the ingredients back");
  await expect(page.getByRole("status", { name: "Reply" })).toContainText(/garlic/i);

  await builderCommand(page, "add step: Sizzle the garlic gently.");
  await builderCommand(page, "add step: Serve cold.");
  await expect(page.getByRole("button", { name: /Remove step 2.*Serve cold/ })).toBeVisible();
  await builderCommand(page, "remove the last step");
  await expect(page.getByRole("button", { name: /Remove step 2/ })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Garlic Rice Notes" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Edit ingredient 1.*1.*garlic/i })).toBeVisible();
  await builderCommand(page, "save it");
  const dialog = page.getByRole("dialog", { name: "Save Garlic Rice Notes?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Save recipe" }).dblclick();
  await expect(page).toHaveURL(/\/recipes\/\d+$/);
  await expect(page.getByRole("heading", { name: "Garlic Rice Notes" })).toBeVisible();
  const list = await (await page.request.get("/api/recipes?q=Garlic%20Rice%20Notes")).json();
  expect(list.recipes).toHaveLength(1);
});

test("import preview, edit a recipe, search, favorite, and delete", async ({ page }) => {
  await account(page.request);
  await page.goto("/recipes/import");
  await page.locator('input[type="file"]').setInputFiles({
    name: "tomato-soup.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Tomato Soup\n\nServes 2\n\n## Ingredients\n- 4 tomatoes\n- 2 cups water\n\n## Steps\n1. Chop the tomatoes.\n2. Simmer for 20 minutes.\n"),
  });
  await expect(page.getByRole("heading", { name: "Check the recipe before saving" })).toBeVisible();
  expect((await (await page.request.get("/api/recipes")).json()).recipes).toHaveLength(0);
  await page.getByRole("button", { name: "Save to my recipes" }).click();
  await expect(page.getByRole("heading", { name: "Tomato Soup" })).toBeVisible();
  await page.getByRole("button", { name: "Favorite: Tomato Soup" }).click();
  await expect(page.getByRole("button", { name: "Favorite: Tomato Soup" })).toHaveAttribute("aria-pressed", "true");

  const detailUrl = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("textbox", { name: "Title" }).fill("Summer Tomato Soup");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Summer Tomato Soup" })).toBeVisible();
  expect((await (await page.request.get(`/api${detailUrl}`)).json()).version).toBe(2);

  await page.goto("/recipes");
  await page.getByRole("searchbox", { name: "Search your recipes" }).fill("simmer");
  await page.getByRole("button", { name: "Favorites" }).click();
  await page.getByRole("link", { name: /Summer Tomato Soup/ }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete recipe" }).click();
  await expect(page).toHaveURL(/\/recipes$/);
  expect((await page.request.get(`/api${detailUrl}`)).status()).toBe(404);
});

test("pantry matches, shopping scale, and answers with recipe references", async ({ page }) => {
  await account(page.request);
  const recipe = await savedRecipe(page.request);
  await page.goto("/pantry");
  const pantry = page.getByPlaceholder("Add an ingredient and press Enter");
  await pantry.fill("basmati rice");
  await pantry.press("Enter");
  await page.getByRole("button", { name: "Find recipes" }).click();
  await expect(page.getByRole("link", { name: recipe.title })).toBeVisible();
  await expect(page.getByText(/missing/i).first()).toBeVisible();
  await page.getByRole("link", { name: recipe.title }).click();
  await page.getByRole("button", { name: "Add to shopping list" }).click();
  await page.getByRole("button", { name: "Add 3 ingredients" }).click();
  await page.goto("/shopping");
  await expect(page.getByRole("checkbox", { name: /1 cup basmati rice/i })).toBeVisible();
  await page.getByRole("checkbox", { name: /1 cup basmati rice/i }).click();
  await page.getByRole("textbox", { name: "Add an item" }).fill("2 lemons");
  await page.getByRole("textbox", { name: "Add an item" }).press("Enter");
  await expect(page.getByRole("checkbox", { name: /2 lemons/i })).toBeVisible();
  await page.getByRole("button", { name: `More servings of ${recipe.title}` }).click();
  await expect(page.getByRole("checkbox", { name: /1.*cup.*basmati rice/i })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /3 tbsp ghee/i })).toBeVisible();

  await page.goto("/ask");
  const question = page.getByRole("textbox", { name: "Your question" });
  await question.fill("What should I toast with cumin seeds?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Where this came from" })).toBeVisible();
  await expect(page.getByRole("link", { name: recipe.title }).first()).toHaveAttribute("href", `/recipes/${recipe.id}`);
  await expect(page.getByText(/Step 1/i).first()).toBeVisible();
  await question.fill("Durian marmalade?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByRole("heading", { name: "I couldn't find that in your recipes" })).toBeVisible();
});

test("a recipe's markup-looking title is rendered as text and writes require the app header", async ({ page }) => {
  expect((await page.request.get("/api/profile")).status()).toBe(401);
  await account(page.request);
  const title = '<img src=x onerror="window.recipeExecuted=true">';
  const recipe = await savedRecipe(page.request, title);
  expect((await page.request.patch(`/api/recipes/${recipe.id}`, { data: { favorite: true } })).status()).toBe(403);
  await page.goto(`/recipes/${recipe.id}`);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  expect(await page.evaluate(() => "recipeExecuted" in window)).toBe(false);
  expect((await page.request.patch(`/api/recipes/${recipe.id}`, { headers: writeHeaders, data: { favorite: true } })).ok()).toBe(true);
});
