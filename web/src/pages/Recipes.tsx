import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BookOpen, Download, MessageCircleQuestion, Plus, Search, Star } from "lucide-react";
import { ApiError, listDrafts, listRecipes, patchRecipe, searchRecipes } from "../api/client";
import type { RecipeSummary, SearchHit } from "../api/types";
import { useAsync } from "../api/useAsync";
import { LinkButton } from "../components/book/LinkButton";
import { plural, relativeTime, useDebouncedValue } from "../components/book/util";
import shared from "../components/book/shared.module.css";
import { Banner, Button, EmptyState, IconButton, Input, Skeleton, useToast } from "../components/ui";
import styles from "./Recipes.module.css";

const KIND_LABEL: Record<SearchHit["kind"], string> = {
  title: "Title",
  ingredients: "Ingredients",
  prep: "Prep",
  step: "Step",
  notes: "Notes",
};

function hitPlace(h: SearchHit): string {
  const base = KIND_LABEL[h.kind];
  return h.number != null && (h.kind === "step" || h.kind === "prep") ? `${base} ${h.number}` : base;
}

function RowSkeletons() {
  return (
    <div role="status" aria-label="Loading your recipes" className={shared.skeletons}>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <Skeleton height={22} width={i % 2 ? "55%" : "70%"} />
          <Skeleton height={14} width="40%" />
        </div>
      ))}
    </div>
  );
}

function UnfinishedDrafts() {
  const q = useAsync(() => listDrafts(), []);
  const drafts = q.data?.drafts ?? [];
  if (q.error || drafts.length === 0) return null;
  return (
    <section className={styles.drafts} aria-labelledby="rec-drafts">
      <h2 id="rec-drafts">Unfinished recipes</h2>
      <ul className={shared.list}>
        {drafts.map((d) => (
          <li key={d.id} className={styles.item}>
            <Link to={`/drafts/${d.id}`} className={styles.main}>
              <span className={styles.title}>{d.title.trim() || "Untitled recipe"}</span>
              <span className={styles.meta}>
                {plural(d.ingredients.length, "ingredient")}, {plural(d.steps.length, "step")}. Edited{" "}
                {relativeTime(d.updated_at)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function Recipes() {
  const toast = useToast();
  const [text, setText] = useState("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const q = useDebouncedValue(text.trim(), 300);

  // Everything in the book (optionally only favorites). Search narrows it down.
  const all = useAsync((signal) => listRecipes({ favorites: favoritesOnly }, signal), [favoritesOnly]);
  const matched = useAsync(
    async (signal) => (q ? await listRecipes({ q, favorites: favoritesOnly }, signal) : null),
    [q, favoritesOnly],
  );
  const hitsQ = useAsync(
    async (signal) => {
      if (!q) return null;
      try {
        return (await searchRecipes(q, signal)).results;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") throw err;
        return [] as SearchHit[]; // snippets are a bonus; the list still works without them
      }
    },
    [q],
  );

  // Optimistic favorite flips, keyed by recipe id.
  const [overrides, setOverrides] = useState<Record<number, boolean>>({});
  const [pending, setPending] = useState<Set<number>>(new Set());

  const hits = hitsQ.data ?? [];
  const snippets = useMemo(() => {
    const m = new Map<number, SearchHit>();
    for (const h of hits) {
      if (h.kind === "title" || !h.snippet) continue;
      if (!m.has(h.recipe_id)) m.set(h.recipe_id, h);
    }
    return m;
  }, [hits]);

  const recipes: RecipeSummary[] = useMemo(() => {
    const everything = all.data?.recipes ?? [];
    if (!q) return everything;
    const primary = matched.data?.recipes ?? [];
    const seen = new Set(primary.map((r) => r.id));
    const extra = everything.filter((r) => !seen.has(r.id) && hits.some((h) => h.recipe_id === r.id));
    return [...primary, ...extra];
  }, [all.data, matched.data, hits, q]);

  const isFav = (r: RecipeSummary) => overrides[r.id] ?? r.favorite;
  const shown = favoritesOnly ? recipes.filter((r) => isFav(r) || pending.has(r.id)) : recipes;

  async function toggleFavorite(r: RecipeSummary) {
    const next = !isFav(r);
    setOverrides((o) => ({ ...o, [r.id]: next }));
    setPending((p) => new Set(p).add(r.id));
    try {
      await patchRecipe(r.id, { favorite: next });
      // The override stays until the list is fetched again, so quick successive taps can't undo each other.
    } catch (err) {
      setOverrides((o) => {
        const { [r.id]: _drop, ...rest } = o;
        return rest;
      });
      toast.error(err instanceof ApiError ? err.detail : `Couldn't change the favorite on ${r.title}. Try again.`);
    } finally {
      setPending((p) => {
        const n = new Set(p);
        n.delete(r.id);
        return n;
      });
    }
  }

  const loading = all.loading && !all.data;
  const searching = Boolean(q) && (matched.loading || hitsQ.loading);
  const error = all.error ?? (q ? matched.error : null);
  const bookIsEmpty = !loading && !error && (all.data?.recipes.length ?? 0) === 0 && !favoritesOnly && !q;

  const [announce, setAnnounce] = useState("");
  useEffect(() => {
    if (loading || searching || error) return;
    setAnnounce(q || favoritesOnly ? `${plural(shown.length, "recipe")} found` : "");
  }, [shown.length, loading, searching, error, q, favoritesOnly]);

  return (
    <div className={[shared.page, styles.page].join(" ")}>
      <div className={shared.head}>
        <h1>Recipes</h1>
        <LinkButton to="/community">Browse Community Recipes</LinkButton>
        <div className={shared.headActions}>
          <LinkButton to="/recipes/new" variant="primary" icon={<Plus size={20} strokeWidth={1.75} />}>
            Add a recipe
          </LinkButton>
          <LinkButton to="/recipes/import" icon={<Download size={20} strokeWidth={1.75} />}>
            Import
          </LinkButton>
          <LinkButton to="/ask" variant="ghost" icon={<MessageCircleQuestion size={20} strokeWidth={1.75} />}>
            Ask your recipes
          </LinkButton>
        </div>
      </div>

      <UnfinishedDrafts />

      {!bookIsEmpty && (
        <div className={styles.toolbar} role="search">
          <label className={styles.search}>
            <span className={shared.srOnly}>Search your recipes</span>
            <Input
              type="search"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Search by name, ingredient or step"
              leading={<Search size={20} strokeWidth={1.75} aria-hidden="true" />}
              autoComplete="off"
              enterKeyHint="search"
            />
          </label>
          <button
            type="button"
            className={styles.filter}
            aria-pressed={favoritesOnly}
            onClick={() => setFavoritesOnly((v) => !v)}
          >
            <Star size={20} strokeWidth={1.75} aria-hidden="true" fill={favoritesOnly ? "currentColor" : "none"} />
            Favorites
          </button>
        </div>
      )}

      <section aria-label="Your recipes" aria-busy={loading || searching} className={shared.section}>
        <p className={shared.srOnly} role="status">
          {announce}
        </p>
        {error ? (
          <Banner
            tone="danger"
            title="Couldn't load your recipes."
            action={
              <Button
                onClick={() => {
                  all.reload();
                  matched.reload();
                }}
              >
                Try again
              </Button>
            }
          >
            {error.detail}
          </Banner>
        ) : loading ? (
          <RowSkeletons />
        ) : bookIsEmpty ? (
          <EmptyState
            icon={<BookOpen size={24} strokeWidth={1.75} />}
            title="Your recipe book is empty"
            description="Type or dictate a family recipe, or import one from a web page or a file. Saved recipes show up here."
            action={
              <div className={shared.headActions}>
                <LinkButton to="/recipes/new" variant="primary" icon={<Plus size={20} strokeWidth={1.75} />}>
                  Add a recipe
                </LinkButton>
                <LinkButton to="/recipes/import" icon={<Download size={20} strokeWidth={1.75} />}>
                  Import
                </LinkButton>
              </div>
            }
          />
        ) : shown.length === 0 && !searching ? (
          <EmptyState
            title={q ? `Nothing matches "${q}"` : "No favorites yet"}
            description={
              q
                ? "Try a shorter word, an ingredient, or part of a step."
                : "Tap the star beside a recipe to keep it here."
            }
            action={
              q || favoritesOnly ? (
                <Button
                  onClick={() => {
                    setText("");
                    setFavoritesOnly(false);
                  }}
                >
                  Show all recipes
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {(q || favoritesOnly) && (
              <p className={styles.count} aria-hidden="true">
                {searching ? "Searching…" : plural(shown.length, "recipe")}
              </p>
            )}
            <ul className={shared.list}>
              {shown.map((r) => {
                const hit = snippets.get(r.id);
                const fav = isFav(r);
                return (
                  <li key={r.id} className={styles.item}>
                    <Link to={`/recipes/${r.id}`} className={styles.main}>
                      <span className={styles.title}>{r.title}</span>
                      <span className={styles.meta}>
                        {r.source_label}. {plural(r.servings, "serving")}, {plural(r.ingredient_count, "ingredient")},{" "}
                        {plural(r.step_count, "step")}
                      </span>
                      {hit && (
                        <span className={styles.snippet}>
                          <span className={styles.meta}>{hitPlace(hit)}: </span>
                          {hit.snippet}
                        </span>
                      )}
                    </Link>
                    <IconButton
                      className={styles.star}
                      label={`Favorite: ${r.title}`}
                      pressed={fav}
                      disabled={pending.has(r.id)}
                      icon={<Star size={22} strokeWidth={1.75} fill={fav ? "currentColor" : "none"} />}
                      onClick={() => void toggleFavorite(r)}
                    />
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
