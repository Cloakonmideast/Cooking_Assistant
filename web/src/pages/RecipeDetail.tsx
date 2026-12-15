import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ChefHat, Pencil, ShoppingBasket, Star, Trash2 } from "lucide-react";
import {
  ApiError,
  addShoppingFromRecipe,
  createCook,
  deleteRecipe,
  getRecipe,
  patchRecipe,
  updateRecipe,
} from "../api/client";
import type { RecipeDetail as RecipeDetailData } from "../api/types";
import { useAsync } from "../api/useAsync";
import { LinkButton } from "../components/book/LinkButton";
import {
  IngredientLines,
  StepList,
  StepsEditor,
  WarningBanner,
  fromEditable,
  toEditable,
  type EditableStep,
} from "../components/book/RecipeParts";
import { errorText, plural } from "../components/book/util";
import shared from "../components/book/shared.module.css";
import { usePageTitle } from "../layout/ShellMeta";
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  SkeletonLines,
  Skeleton,
  Stepper,
  Textarea,
  useToast,
} from "../components/ui";
import styles from "./RecipeDetail.module.css";

function Loading() {
  return (
    <div role="status" aria-label="Loading the recipe" className={shared.skeletons}>
      <Skeleton height={36} width="55%" />
      <Skeleton height={16} width="35%" />
      <SkeletonLines lines={5} />
      <SkeletonLines lines={4} />
    </div>
  );
}

export default function RecipeDetail() {
  const { id: idParam } = useParams();
  const id = Number(idParam);
  const q = useAsync(() => getRecipe(id), [id]);
  const [editing, setEditing] = useState(false);
  const recipe = q.data;
  usePageTitle(recipe?.title);

  useEffect(() => {
    setEditing(false);
  }, [id]);

  if (!Number.isInteger(id) || id <= 0 || (q.error && q.error.status === 404)) {
    return (
      <div className={shared.page}>
        <EmptyState
          title="That recipe isn't here"
          description="The link may be old, or the recipe was deleted."
          action={<Link to="/recipes">Back to your recipes</Link>}
        />
      </div>
    );
  }
  if (q.error && !recipe) {
    return (
      <div className={shared.page}>
        <Banner tone="danger" title="Couldn't load this recipe." action={<Button onClick={q.reload}>Try again</Button>}>
          {q.error.detail}
        </Banner>
      </div>
    );
  }
  if (!recipe) {
    return (
      <div className={[shared.page, styles.page].join(" ")}>
        <Loading />
      </div>
    );
  }

  return editing ? (
    <EditRecipe
      recipe={recipe}
      onCancel={() => setEditing(false)}
      onSaved={(r) => {
        q.setData(r);
        setEditing(false);
      }}
    />
  ) : (
    <ViewRecipe recipe={recipe} onChange={(r) => q.setData(r)} onEdit={() => setEditing(true)} />
  );
}

function ViewRecipe({
  recipe,
  onChange,
  onEdit,
}: {
  recipe: RecipeDetailData;
  onChange: (r: RecipeDetailData) => void;
  onEdit: () => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const [cooking, setCooking] = useState(false);
  const [cookError, setCookError] = useState<string | null>(null);
  const [favBusy, setFavBusy] = useState(false);
  const [favorite, setFavorite] = useState(recipe.favorite);
  const [shopOpen, setShopOpen] = useState(false);
  const [shopServings, setShopServings] = useState(recipe.servings);
  const [shopBusy, setShopBusy] = useState(false);
  const [shopError, setShopError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => setFavorite(recipe.favorite), [recipe.favorite]);

  const prepSteps = recipe.recipe.prep.length > 0 ? recipe.recipe.prep : recipe.derived_prep;
  const prepIsDerived = recipe.recipe.prep.length === 0 && recipe.derived_prep.length > 0;
  const basedOnId = recipe.source_kind === "variant" ? recipe.source_ref?.recipe_id : undefined;
  const basedOnName = recipe.source_label.replace(/^Your version of\s+/i, "");

  async function cookThis() {
    setCooking(true);
    setCookError(null);
    try {
      const cook = await createCook({ recipe_id: recipe.id });
      navigate(`/cook/${cook.id}`);
    } catch (err) {
      setCooking(false);
      setCookError(errorText(err, "Couldn't start cooking. Try again."));
    }
  }

  async function toggleFavorite() {
    const next = !favorite;
    setFavorite(next);
    setFavBusy(true);
    try {
      onChange(await patchRecipe(recipe.id, { favorite: next }));
    } catch (err) {
      setFavorite(!next);
      toast.error(errorText(err, "Couldn't change the favorite. Try again."));
    } finally {
      setFavBusy(false);
    }
  }

  async function addToShopping() {
    setShopBusy(true);
    setShopError(null);
    try {
      const r = await addShoppingFromRecipe({ recipe_id: recipe.id, servings: shopServings });
      setShopOpen(false);
      toast.success(`Added ${plural(r.items.length, "item")} for ${plural(shopServings, "serving")} to your shopping list.`);
    } catch (err) {
      setShopError(errorText(err, "Couldn't add to your shopping list. Try again."));
    } finally {
      setShopBusy(false);
    }
  }

  async function remove() {
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteRecipe(recipe.id);
      toast.success(`Deleted ${recipe.title}.`);
      navigate("/recipes", { replace: true });
    } catch (err) {
      setDeleting(false);
      setDeleteError(errorText(err, "Couldn't delete the recipe. Try again."));
    }
  }

  return (
    <div className={[shared.page, styles.page].join(" ")}>
      <div className={styles.titleBlock}>
        <h1 className={styles.title}>{recipe.title}</h1>
        <div className={styles.meta}>
          <span>
            {recipe.source_ref?.post_id ? (
              <Link to={`/community/${recipe.source_ref.post_id}`}>{recipe.source_label}</Link>
            ) : basedOnId ? (
              <>
                Based on <Link to={`/recipes/${basedOnId}`}>{basedOnName}</Link>
              </>
            ) : (
              recipe.source_label
            )}
          </span>
          <span>{plural(recipe.servings, "serving")}</span>
          {recipe.version > 1 && <span>Version {recipe.version}</span>}
        </div>
      </div>

      <WarningBanner warnings={recipe.warnings} />
      {cookError && <Banner tone="danger">{cookError}</Banner>}

      <div className={styles.actions}>
        <Button variant="primary" size="lg" loading={cooking} icon={<ChefHat size={22} strokeWidth={1.75} />} onClick={() => void cookThis()}>
          Cook this
        </Button>
        <IconButton
          variant="secondary"
          label={`Favorite: ${recipe.title}`}
          pressed={favorite}
          disabled={favBusy}
          icon={<Star size={22} strokeWidth={1.75} fill={favorite ? "currentColor" : "none"} />}
          onClick={() => void toggleFavorite()}
        />
        <Button
          icon={<ShoppingBasket size={20} strokeWidth={1.75} />}
          aria-expanded={shopOpen}
          onClick={() => {
            setShopOpen((o) => !o);
            setShopError(null);
          }}
        >
          Add to shopping list
        </Button>
        <Button icon={<Pencil size={20} strokeWidth={1.75} />} onClick={onEdit}>
          Edit
        </Button>
        <LinkButton to={`/recipes/${recipe.id}/publish`}>Publish or update public recipe</LinkButton>
        <Button variant="danger" icon={<Trash2 size={20} strokeWidth={1.75} />} onClick={() => setConfirmDelete(true)}>
          Delete
        </Button>
      </div>

      {shopOpen && (
        <div className={styles.shopRow} role="group" aria-label="Add to shopping list">
          <span className={styles.shopLabel}>Buy for</span>
          <Stepper label="Servings" value={shopServings} onChange={setShopServings} unit={shopServings === 1 ? "serving" : "servings"} />
          <Button loading={shopBusy} onClick={() => void addToShopping()}>
            Add {recipe.ingredient_count} ingredients
          </Button>
          <Button variant="ghost" onClick={() => setShopOpen(false)}>
            Cancel
          </Button>
          {shopError && (
            <div style={{ flexBasis: "100%" }}>
              <Banner tone="danger">{shopError}</Banner>
            </div>
          )}
        </div>
      )}

      {recipe.notes.trim() && (
        <section className={shared.section} aria-labelledby="rd-notes">
          <h2 id="rd-notes">Notes</h2>
          <p className={styles.notes}>{recipe.notes}</p>
        </section>
      )}

      <div className={styles.cols}>
        <section className={shared.section} aria-labelledby="rd-ing">
          <h2 id="rd-ing">Ingredients</h2>
          {recipe.ingredient_lines.length > 0 ? (
            <IngredientLines lines={recipe.ingredient_lines} />
          ) : (
            <p className={shared.muted}>This recipe has no ingredients yet. Use Edit to add some.</p>
          )}
        </section>

        <div className={styles.right}>
          {prepSteps.length > 0 && (
            <section className={shared.section} aria-labelledby="rd-prep">
              <h2 id="rd-prep">Prep</h2>
              {prepIsDerived && <p className={styles.derived}>Worked out from the notes on the ingredients.</p>}
              <StepList steps={prepSteps} label="Prep" />
            </section>
          )}
          <section className={shared.section} aria-labelledby="rd-steps">
            <h2 id="rd-steps">Steps</h2>
            {recipe.recipe.steps.length > 0 ? (
              <StepList steps={recipe.recipe.steps} label="Steps" />
            ) : (
              <p className={shared.muted}>This recipe has no steps yet. Use Edit to add some.</p>
            )}
          </section>
        </div>
      </div>

      <Dialog
        open={confirmDelete}
        onClose={() => !deleting && setConfirmDelete(false)}
        tone="danger"
        title={`Delete ${recipe.title}?`}
        description="It will be removed from your recipe book. This can't be undone from here."
        actions={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)} disabled={deleting}>
              Keep recipe
            </Button>
            <Button variant="danger" loading={deleting} onClick={() => void remove()}>
              Delete recipe
            </Button>
          </>
        }
      >
        {deleteError && <Banner tone="danger">{deleteError}</Banner>}
      </Dialog>
    </div>
  );
}

function EditRecipe({
  recipe,
  onCancel,
  onSaved,
}: {
  recipe: RecipeDetailData;
  onCancel: () => void;
  onSaved: (r: RecipeDetailData) => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState(recipe.recipe.title);
  const [servings, setServings] = useState(String(recipe.recipe.servings));
  const [ingredients, setIngredients] = useState(recipe.ingredient_lines.join("\n"));
  const [prep, setPrep] = useState<EditableStep[]>(() => toEditable(recipe.recipe.prep));
  const [steps, setSteps] = useState<EditableStep[]>(() => toEditable(recipe.recipe.steps));
  const [notes, setNotes] = useState(recipe.notes);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ title?: string; servings?: string; ingredients?: string; steps?: string }>({});

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    const n = Number(servings);
    const stepList = fromEditable(steps);
    const lines = ingredients.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!title.trim()) next.title = "Give the recipe a title.";
    if (!Number.isInteger(n) || n < 1 || n > 50) next.servings = "Servings must be a whole number from 1 to 50.";
    if (lines.length === 0) next.ingredients = "Add at least one ingredient, one per line.";
    if (stepList.length === 0) next.steps = "Add at least one step.";
    setErrors(next);
    if (Object.keys(next).length) return;

    setSaving(true);
    setError(null);
    try {
      const saved = await updateRecipe(
        recipe.id,
        {
          title: title.trim(),
          servings: n,
          ingredients: lines,
          prep: fromEditable(prep),
          steps: stepList,
        },
        notes,
      );
      toast.success(`Saved as version ${saved.version}. Earlier versions are kept.`);
      onSaved(saved);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Couldn't save your changes. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={[shared.page, styles.page].join(" ")}>
      <h1>Edit recipe</h1>
      <form className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
        <p className={styles.versionNote}>
          Saving creates a new version of this recipe. Earlier versions are kept on the server.
        </p>
        <div className={styles.formRow}>
          <Field label="Title" error={errors.title} required>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} disabled={saving} autoComplete="off" />
          </Field>
          <Field label="Servings" error={errors.servings} required>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={50}
              value={servings}
              onChange={(e) => setServings(e.target.value)}
              disabled={saving}
              style={{ width: "6rem" }}
            />
          </Field>
        </div>
        <Field
          label="Ingredients"
          hint="One per line, like 2 cloves garlic, minced. Lines you don't touch stay exactly as saved."
          error={errors.ingredients}
          required
        >
          <Textarea rows={8} value={ingredients} onChange={(e) => setIngredients(e.target.value)} disabled={saving} />
        </Field>
        <section className={shared.section} aria-labelledby="ed-prep">
          <h2 id="ed-prep">Prep</h2>
          <p className={styles.versionNote}>Optional jobs to do before the heat goes on, like soaking or chopping.</p>
          <StepsEditor steps={prep} onChange={setPrep} noun="Prep job" disabled={saving} />
        </section>
        <section className={shared.section} aria-labelledby="ed-steps">
          <h2 id="ed-steps">Steps</h2>
          {errors.steps && (
            <p role="alert" style={{ color: "var(--chilli-600)", fontWeight: 600 }}>
              {errors.steps}
            </p>
          )}
          <StepsEditor steps={steps} onChange={setSteps} noun="Step" disabled={saving} />
        </section>
        <Field label="Notes" hint="Your own reminders about this recipe.">
          <Textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={saving} />
        </Field>
        {error && <Banner tone="danger">{error}</Banner>}
        <div className={styles.saveRow}>
          <Button type="submit" variant="primary" size="lg" loading={saving}>
            Save changes
          </Button>
          <Button variant="ghost" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
        </div>
      </form>
    </div>
  );
}
