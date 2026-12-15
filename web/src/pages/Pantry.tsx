import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChefHat, Search } from "lucide-react";
import { ApiError, createCook, getProfile, suggestFromPantry } from "../api/client";
import type { PantryMatch } from "../api/types";
import { useAsync } from "../api/useAsync";
import { WarningBanner } from "../components/book/RecipeParts";
import { errorText, plural } from "../components/book/util";
import shared from "../components/book/shared.module.css";
import { Banner, Button, EmptyState, Field, Input, Skeleton, SkeletonLines, TagInput, useToast } from "../components/ui";
import styles from "./Pantry.module.css";

const COMMON = ["onion", "tomato", "rice", "dal", "atta", "potato", "ghee", "eggs", "paneer", "curd"];

function norm(s: string) {
  return s.trim().toLowerCase();
}

export default function Pantry() {
  const navigate = useNavigate();
  const toast = useToast();
  const profileQ = useAsync(() => getProfile(), []);
  const [have, setHave] = useState<string[]>([]);
  const seeded = useRef(false);

  useEffect(() => {
    if (profileQ.data && !seeded.current) {
      seeded.current = true;
      setHave(profileQ.data.pantry);
    }
  }, [profileQ.data]);

  const [matches, setMatches] = useState<PantryMatch[] | null>(null);
  const [searchedFor, setSearchedFor] = useState<string[]>([]);
  const [finding, setFinding] = useState(false);
  const [findError, setFindError] = useState<string | null>(null);
  const [cookingId, setCookingId] = useState<number | null>(null);
  const [dish, setDish] = useState("");
  const [making, setMaking] = useState(false);
  const [makeError, setMakeError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  async function find() {
    setFinding(true);
    setFindError(null);
    try {
      const r = await suggestFromPantry(have);
      setMatches([...r.matches].sort((a, b) => b.score - a.score));
      setSearchedFor(have);
    } catch (err) {
      setFindError(errorText(err, "Couldn't look through your recipes. Try again."));
    } finally {
      setFinding(false);
    }
  }

  async function cookFromBook(m: PantryMatch) {
    setCookingId(m.recipe_id);
    try {
      const cook = await createCook({ recipe_id: m.recipe_id });
      navigate(`/cook/${cook.id}`);
    } catch (err) {
      setCookingId(null);
      toast.error(errorText(err, "Couldn't start cooking. Try again."));
    }
  }

  async function makeNew(e: FormEvent) {
    e.preventDefault();
    setMaking(true);
    setMakeError(null);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const cook = await createCook(
        { generate: { dish: dish.trim() || "something I can make with what I have", pantry: have } },
        ctrl.signal,
      );
      navigate(`/cook/${cook.id}`);
    } catch (err) {
      setMaking(false);
      if (err instanceof DOMException && err.name === "AbortError") return;
      setMakeError(err instanceof ApiError ? err.detail : "Couldn't write a recipe. Try again.");
    }
  }

  const stale = matches !== null && JSON.stringify(searchedFor) !== JSON.stringify(have);

  return (
    <div className={[shared.page, styles.page].join(" ")}>
      <h1>Pantry</h1>

      <section className={shared.section} aria-labelledby="pn-have">
        <h2 id="pn-have">What you have</h2>
        {profileQ.loading && !profileQ.data ? (
          <div role="status" aria-label="Loading your pantry" className={shared.skeletons}>
            <Skeleton height={48} />
            <SkeletonLines lines={2} />
          </div>
        ) : (
          <>
            {profileQ.error && (
              <Banner tone="warning" title="Couldn't load your usual pantry." action={<Button onClick={profileQ.reload}>Try again</Button>}>
                {profileQ.error.detail} You can still add what you have below.
              </Banner>
            )}
            <Field
              label="Ingredients on hand"
              hint={
                <>
                  Starts from your usual pantry. Change that list in your <Link to="/profile">profile</Link>; edits here
                  are for this search only.
                </>
              }
            >
              <TagInput value={have} onChange={setHave} suggestions={COMMON} noun="ingredient" placeholder="Add an ingredient and press Enter" />
            </Field>
            <div className={styles.actions}>
              <Button
                variant="primary"
                size="lg"
                loading={finding}
                disabled={have.length === 0}
                icon={<Search size={22} strokeWidth={1.75} />}
                onClick={() => void find()}
              >
                Find recipes
              </Button>
              {have.length === 0 && <span className={shared.muted}>Add at least one ingredient first.</span>}
            </div>
          </>
        )}
      </section>

      <section className={shared.section} aria-labelledby="pn-results" aria-busy={finding}>
        <h2 id="pn-results">Recipes you can make</h2>
        {findError && (
          <Banner tone="danger" title="Couldn't find recipes." action={<Button onClick={() => void find()}>Try again</Button>}>
            {findError}
          </Banner>
        )}
        {finding && !matches ? (
          <div role="status" aria-label="Looking through your recipes" className={shared.skeletons}>
            <Skeleton height={24} width="50%" />
            <SkeletonLines lines={3} />
          </div>
        ) : matches === null ? (
          <p className={shared.muted}>Press Find recipes to see which of your recipes fit what you have.</p>
        ) : matches.length === 0 ? (
          <EmptyState
            title="None of your recipes fit yet"
            description="Nothing in your book is close to what you have. Add more ingredients, or have a new recipe written from these."
          />
        ) : (
          <>
            {stale && <Banner tone="info">Your ingredients changed since this search. Press Find recipes to update the list.</Banner>}
            <p className={shared.muted} role="status">
              {plural(matches.length, "recipe")}, best fit first.
            </p>
            <ul className={styles.matches}>
              {matches.map((m) => {
                const pct = Math.round(m.score * 100);
                const swapFor = (line: string) => m.swaps.filter((s) => norm(s.missing) === norm(line));
                const usedSwaps = new Set(m.missing.flatMap((line) => swapFor(line)));
                const loose = m.swaps.filter((s) => !usedSwaps.has(s));
                return (
                  <li key={m.recipe_id} className={styles.match}>
                    <div className={styles.matchHead}>
                      <div className={styles.matchTitle}>
                        <Link to={`/recipes/${m.recipe_id}`} className={styles.matchName}>
                          {m.title}
                        </Link>
                        <span className={styles.percent}>
                          {pct}% match. You have {m.have.length}, missing {m.missing.length}.
                        </span>
                      </div>
                      <Button
                        icon={<ChefHat size={20} strokeWidth={1.75} />}
                        loading={cookingId === m.recipe_id}
                        disabled={cookingId !== null && cookingId !== m.recipe_id}
                        onClick={() => void cookFromBook(m)}
                        aria-label={`Cook this: ${m.title}`}
                      >
                        Cook this
                      </Button>
                    </div>
                    <WarningBanner warnings={m.warnings} title="Check this against your profile" />
                    <div className={styles.cols}>
                      <div>
                        <p className={styles.subhead}>You have</p>
                        {m.have.length > 0 ? (
                          <p className={styles.have}>{m.have.join(", ")}</p>
                        ) : (
                          <p className={shared.muted}>Nothing from this recipe yet.</p>
                        )}
                      </div>
                      <div>
                        <p className={styles.subhead}>Missing</p>
                        {m.missing.length > 0 ? (
                          <ul className={styles.plain}>
                            {m.missing.map((line, i) => (
                              <li key={i} className={styles.missing}>
                                {line}
                                {swapFor(line).map((s, j) => (
                                  <span key={j} className={styles.swap}>
                                    Use <b>{s.use}</b>. {s.note}
                                  </span>
                                ))}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className={shared.muted}>Nothing. You can make it now.</p>
                        )}
                        {loose.length > 0 && (
                          <ul className={styles.plain} aria-label="Other swaps">
                            {loose.map((s, i) => (
                              <li key={i} className={styles.swap}>
                                Instead of {s.missing}, use <b>{s.use}</b>. {s.note}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      <section className={[shared.section, shared.sectionRule].join(" ")} aria-labelledby="pn-new">
        <h2 id="pn-new">Make something new with these</h2>
        <p className={styles.fine}>
          Have a recipe written from what's on your list, checked against your allergies and diet. It opens as a
          cook you can follow right away.
        </p>
        <form className={styles.make} onSubmit={(e) => void makeNew(e)}>
          <div className={styles.makeRow}>
            <Field label="What kind of dish? (optional)">
              <Input
                value={dish}
                onChange={(e) => setDish(e.target.value)}
                placeholder="a dry sabzi, or something with eggs"
                disabled={making}
                autoComplete="off"
              />
            </Field>
            <Button
              type="submit"
              loading={making}
              disabled={have.length === 0}
            >
              {making ? "Writing a recipe" : "Make something new"}
            </Button>
            {making && (
              <Button variant="ghost" onClick={() => abortRef.current?.abort()}>
                Cancel
              </Button>
            )}
          </div>
          {making && (
            <div role="status" className={shared.skeletons}>
              <p className={shared.muted}>Writing a recipe from your ingredients. This can take a few seconds.</p>
              <SkeletonLines lines={3} />
            </div>
          )}
          {makeError && <Banner tone="danger">{makeError}</Banner>}
        </form>
      </section>
    </div>
  );
}
