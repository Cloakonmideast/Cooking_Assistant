import type { Profile, SetupField } from "../api/types";
import { Field, Stepper, TagInput, Button } from "./ui";
import styles from "./ProfileFields.module.css";

export type ProfileFieldsValue = Pick<
  Profile,
  "allergies" | "intolerances" | "diets" | "dislikes" | "preferences" | "pantry" | "usual_servings"
>;

const ALLERGIES = ["peanuts", "tree nuts", "milk", "eggs", "fish", "shellfish", "soy", "wheat", "sesame", "mustard"];
const INTOLERANCES = ["lactose intolerance", "celiac disease", "gluten sensitivity", "diabetes", "high blood pressure", "IBS"];
const DIETS = ["vegetarian", "vegan", "eggetarian", "jain", "no onion no garlic", "halal", "pescatarian", "gluten-free"];
const DISLIKES = ["bitter gourd", "okra", "mushrooms", "eggplant", "coriander", "fennel"];
const LIKES = ["spicy food", "south indian", "north indian", "one-pot meals", "quick meals", "street food"];
const PANTRY = ["rice", "atta", "toor dal", "moong dal", "onions", "tomatoes", "ghee", "oil", "salt", "turmeric", "cumin seeds", "red chilli powder"];

export interface ProfileFieldsProps {
  value: ProfileFieldsValue;
  onChange: (next: ProfileFieldsValue) => void;
  disabled?: boolean;
  activeField?: SetupField | null;
}

/** The profile's food fields as editable tag inputs. Shared by onboarding and the Profile page. */
export function ProfileFields({ value, onChange, disabled, activeField }: ProfileFieldsProps) {
  const set = <K extends keyof ProfileFieldsValue>(key: K, v: ProfileFieldsValue[K]) => onChange({ ...value, [key]: v });
  const active = (field: SetupField) => field === activeField ? styles.active : undefined;
  return (
    <div className={styles.root}>
      <div className={styles.group}>
        <h3>Keep me safe</h3>
        <Field className={active("allergies")} label="Allergies" hint="Recipes are checked against these, and you get a warning before you start. A nuts allergy covers peanuts.">
          <TagInput value={value.allergies} onChange={(v) => set("allergies", v)} suggestions={ALLERGIES} noun="allergy" placeholder="e.g. peanuts" disabled={disabled} />
        </Field>
        <Field className={active("intolerances")} label="Health conditions and intolerances" hint="Anything that changes what you can eat.">
          <TagInput value={value.intolerances} onChange={(v) => set("intolerances", v)} suggestions={INTOLERANCES} noun="condition" placeholder="e.g. lactose intolerance" disabled={disabled} />
        </Field>
        <Field className={active("diets")} label="Diets" hint="Recipes that don't fit are flagged.">
          <TagInput value={value.diets} onChange={(v) => set("diets", v)} suggestions={DIETS} noun="diet" placeholder="e.g. vegetarian" disabled={disabled} />
        </Field>
      </div>

      <div className={styles.group}>
        <h3>Taste</h3>
        <Field className={active("dislikes")} label="Dislikes" hint="Ingredients you would rather not cook with.">
          <TagInput value={value.dislikes} onChange={(v) => set("dislikes", v)} suggestions={DISLIKES} noun="dislike" placeholder="e.g. okra" disabled={disabled} />
        </Field>
        <Field className={active("preferences")} label="Likes" hint="Foods and styles you enjoy.">
          <TagInput value={value.preferences} onChange={(v) => set("preferences", v)} suggestions={LIKES} noun="like" placeholder="e.g. spicy food" disabled={disabled} />
        </Field>
      </div>

      <div className={styles.group}>
        <h3>Kitchen</h3>
        <Field className={active("pantry")} label="Usually in my pantry" hint="Used for pantry suggestions. You can change what you have right now on the Pantry page.">
          <TagInput value={value.pantry} onChange={(v) => set("pantry", v)} suggestions={PANTRY} noun="pantry item" placeholder="e.g. basmati rice" disabled={disabled} />
        </Field>
        <div className={[styles.servings, active("usual_servings")].filter(Boolean).join(" ")}>
          <span className={styles.servingsLabel}>
            Usual servings
          </span>
          <p className={styles.servingsHint}>How many people you usually cook for.</p>
          <div className={styles.servingsRow}>
            <Stepper
              label="Usual servings"
              value={value.usual_servings}
              onChange={(n) => set("usual_servings", n)}
              min={1}
              max={50}
              startAt={4}
              unit="servings"
              decreaseLabel="Fewer usual servings"
              increaseLabel="More usual servings"
              disabled={disabled}
            />
            {value.usual_servings !== null && (
              <Button variant="ghost" onClick={() => set("usual_servings", null)} disabled={disabled}>
                Clear
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
