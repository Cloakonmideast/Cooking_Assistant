import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import { AuthProvider, PublicOnly, RequireOnboarded, RequireSignedIn } from "./auth";
import { ToastProvider } from "./components/ui";
import { ChefVoice } from "./components/ChefVoice";
import { ShellLayout } from "./layout/AppShell";
import { KitchenTimers } from "./layout/KitchenTimers";
import Ask from "./pages/Ask";
import Builder from "./pages/Builder";
import Cook from "./pages/Cook";
import { CommunityDirectory, CommunityLayout, CommunityModeration, CommunityRecipe } from "./pages/Community";
import Home from "./pages/Home";
import Import from "./pages/Import";
import Onboarding from "./pages/Onboarding";
import Pantry from "./pages/Pantry";
import Profile from "./pages/Profile";
import PublishRecipe from "./pages/PublishRecipe";
import RecipeDetail from "./pages/RecipeDetail";
import Recipes from "./pages/Recipes";
import Shopping from "./pages/Shopping";
import SignIn from "./pages/SignIn";
import SignUp from "./pages/SignUp";

function NotFound() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 480 }}>
      <h1>That page isn't here.</h1>
      <p>The link may be old, or the recipe may have been deleted.</p>
      <p>
        <Link to="/">Back to Cook</Link>
      </p>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <KitchenTimers>
            <Routes>
              <Route element={<CommunityLayout />}>
                <Route path="/community" element={<CommunityDirectory />} />
                <Route path="/community/:id" element={<CommunityRecipe />} />
              </Route>
              <Route element={<PublicOnly />}>
                <Route path="/signin" element={<SignIn />} />
                <Route path="/signup" element={<SignUp />} />
              </Route>

              <Route element={<RequireSignedIn />}>
                <Route path="/onboarding" element={<Onboarding />} />
              </Route>

              <Route element={<RequireOnboarded />}>
                <Route element={<ShellLayout />}>
                  <Route index element={<Home />} />
                  <Route path="/cook/:cookId" element={<Cook />} />
                  <Route path="/recipes" element={<Recipes />} />
                  <Route path="/recipes/import" element={<Import />} />
                  <Route path="/recipes/new" element={<Builder />} />
                  <Route path="/recipes/:id" element={<RecipeDetail />} />
                  <Route path="/recipes/:id/publish" element={<PublishRecipe />} />
                  <Route path="/community/moderation" element={<CommunityModeration />} />
                  <Route path="/drafts/:id" element={<Builder />} />
                  <Route path="/pantry" element={<Pantry />} />
                  <Route path="/shopping" element={<Shopping />} />
                  <Route path="/ask" element={<Ask />} />
                  <Route path="/profile" element={<Profile />} />
                  <Route path="*" element={<NotFound />} />
                </Route>
              </Route>
            </Routes>
            <ChefVoice />
          </KitchenTimers>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
