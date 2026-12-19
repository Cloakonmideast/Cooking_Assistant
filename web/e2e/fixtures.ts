import { randomUUID } from "node:crypto";
import { expect, test as base, type APIRequestContext, type Page } from "@playwright/test";

export const writeHeaders = { "X-Requested-With": "cooking-web" };

export function identity() {
  return { email: `${randomUUID()}@example.test`, password: "testing-only-password", display_name: "Asha" };
}

export async function account(request: APIRequestContext, voice = false) {
  const signup = await request.post("/api/auth/signup", { headers: writeHeaders, data: identity() });
  expect(signup.status()).toBe(201);
  const complete = await request.post("/api/profile/onboarding", { headers: writeHeaders, data: { voice_consent: voice } });
  expect(complete.ok()).toBeTruthy();
  return signup.json();
}

export async function savedRecipe(request: APIRequestContext, title = "Jeera Rice Test") {
  const response = await request.post("/api/recipes", {
    headers: writeHeaders,
    data: {
      recipe: {
        title, servings: 2,
        ingredients: [
          { name: "basmati rice", quantity: 1, unit: "cup" },
          { name: "ghee", quantity: 2, unit: "tbsp" },
          { name: "cumin seeds", quantity: 1, unit: "tsp" },
        ],
        prep: [{ instruction: "Rinse the basmati rice." }],
        steps: [
          { instruction: "Heat the ghee and toast the cumin seeds." },
          { instruction: "Stir in the basmati rice." },
          { instruction: "Cover and simmer for 12 minutes." },
        ],
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  return response.json();
}

export async function typeToCook(page: Page, text: string) {
  const input = page.getByRole("textbox", { name: "Type to the assistant" });
  await input.fill(text);
  await input.press("Enter");
}

export async function openCook(page: Page, recipeId: number) {
  await page.goto(`/recipes/${recipeId}`);
  await page.getByRole("button", { name: "Cook this" }).click();
  await expect(page).toHaveURL(/\/cook\/\d+$/);
  await expect(page.getByRole("button", { name: "Start cooking" })).toBeVisible();
}

export const test = base.extend<{ observeErrors: void }>({
  observeErrors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && !message.text().startsWith("Failed to load resource:")) {
        errors.push(message.text());
      }
    });
    await use();
    expect(errors).toEqual([]);
  }, { auto: true }],
});
