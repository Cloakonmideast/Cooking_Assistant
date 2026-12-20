import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { Check, Pencil, Plus, ShoppingBasket, Trash2, X } from "lucide-react";
import {
  type ShoppingList,
  addShoppingItem,
  clearCheckedShopping,
  deleteShoppingItem,
  getShopping,
  patchShoppingItem,
  setShoppingSourceServings,
} from "../api/client";
import type { ShoppingItem } from "../api/types";
import { useAsync } from "../api/useAsync";
import { errorText, plural } from "../components/book/util";
import shared from "../components/book/shared.module.css";
import { Banner, Button, Checkbox, EmptyState, IconButton, Input, Skeleton, Stepper, useToast } from "../components/ui";
import styles from "./Shopping.module.css";

interface Group {
  key: string;
  title: string;
  servings: number | null;
  items: ShoppingItem[];
}

export default function Shopping() {
  const toast = useToast();
  const location = useLocation();
  const chefUpdate = (location.state as { chefUpdate?: number } | null)?.chefUpdate;
  const q = useAsync(() => getShopping(), [chefUpdate]);
  // The fetched list is copied into local state so optimistic edits can use functional updates.
  const [list, setList] = useState<ShoppingList | null>(null);
  useEffect(() => {
    if (q.data) setList(q.data);
  }, [q.data]);

  const [text, setText] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [serving, setServing] = useState<Record<string, number>>({});
  const tempId = useRef(-1);

  const update = (fn: (l: ShoppingList) => ShoppingList) => setList((l) => (l ? fn(l) : l));
  const mapItem = (id: number, fn: (i: ShoppingItem) => ShoppingItem) =>
    update((l) => ({ ...l, items: l.items.map((i) => (i.id === id ? fn(i) : i)) }));

  const groups = useMemo<Group[]>(() => {
    if (!list) return [];
    const manual: Group = { key: "", title: list.sources.length > 0 ? "Added by hand" : "Items", servings: null, items: [] };
    const byKey = new Map<string, Group>();
    for (const s of list.sources) byKey.set(s.key, { key: s.key, title: s.title, servings: s.servings, items: [] });
    for (const it of list.items) {
      if (!it.source_key) {
        manual.items.push(it);
        continue;
      }
      let g = byKey.get(it.source_key);
      if (!g) {
        g = { key: it.source_key, title: it.source_title ?? "A recipe", servings: it.servings, items: [] };
        byKey.set(it.source_key, g);
      }
      g.items.push(it);
    }
    const recipeGroups = [...byKey.values()].filter((g) => g.items.length > 0);
    return manual.items.length > 0 ? [manual, ...recipeGroups] : recipeGroups;
  }, [list]);

  const total = list?.items.length ?? 0;
  const checked = list?.items.filter((i) => i.checked).length ?? 0;
  const hasRecipeGroups = groups.some((g) => g.key);

  async function addItem(e: FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t || !list) return;
    const id = tempId.current--;
    const temp: ShoppingItem = {
      id,
      text: t,
      name: t,
      quantity: null,
      unit: null,
      checked: false,
      source: "manual",
      source_key: null,
      source_title: null,
      servings: null,
      user_edited: false,
    };
    update((l) => ({ ...l, items: [...l.items, temp] }));
    setText("");
    try {
      const real = await addShoppingItem(t);
      update((l) => ({ ...l, items: l.items.map((i) => (i.id === id ? real : i)) }));
    } catch (err) {
      update((l) => ({ ...l, items: l.items.filter((i) => i.id !== id) }));
      setText(t);
      toast.error(errorText(err, `Couldn't add ${t}. Try again.`));
    }
  }

  async function toggle(item: ShoppingItem, next: boolean) {
    mapItem(item.id, (i) => ({ ...i, checked: next }));
    try {
      await patchShoppingItem(item.id, { checked: next });
    } catch (err) {
      mapItem(item.id, (i) => ({ ...i, checked: !next }));
      toast.error(errorText(err, `Couldn't update ${item.text}. Try again.`));
    }
  }

  async function saveEdit(item: ShoppingItem) {
    const t = editText.trim();
    if (!t || t === item.text) {
      setEditingId(null);
      return;
    }
    const before = item;
    mapItem(item.id, (i) => ({ ...i, text: t, user_edited: true }));
    setEditingId(null);
    try {
      const real = await patchShoppingItem(item.id, { text: t });
      mapItem(item.id, () => real);
    } catch (err) {
      mapItem(item.id, () => before);
      toast.error(errorText(err, `Couldn't change ${item.text}. Try again.`));
    }
  }

  async function remove(item: ShoppingItem) {
    if (!list) return;
    const index = list.items.findIndex((i) => i.id === item.id);
    update((l) => ({ ...l, items: l.items.filter((i) => i.id !== item.id) }));
    try {
      await deleteShoppingItem(item.id);
    } catch (err) {
      update((l) => {
        const items = [...l.items];
        items.splice(Math.min(index, items.length), 0, item);
        return { ...l, items };
      });
      toast.error(errorText(err, `Couldn't remove ${item.text}. Try again.`));
    }
  }

  async function clearChecked() {
    if (!list) return;
    const removed = list.items.filter((i) => i.checked);
    update((l) => ({ ...l, items: l.items.filter((i) => !i.checked) }));
    try {
      await clearCheckedShopping();
      toast.success(`Cleared ${plural(removed.length, "item")}.`);
    } catch (err) {
      update((l) => ({ ...l, items: [...l.items, ...removed].sort((a, b) => a.id - b.id) }));
      toast.error(errorText(err, "Couldn't clear the checked items. Try again."));
    }
  }

  async function changeServings(g: Group, next: number) {
    if (!list) return;
    const prevServings = g.servings;
    setServing((s) => ({ ...s, [g.key]: next }));
    update((l) => ({ ...l, sources: l.sources.map((s) => (s.key === g.key ? { ...s, servings: next } : s)) }));
    try {
      const r = await setShoppingSourceServings(g.key, next);
      update((l) => {
        const items: ShoppingItem[] = [];
        let placed = false;
        for (const it of l.items) {
          if (it.source_key === g.key) {
            if (!placed) {
              items.push(...r.items);
              placed = true;
            }
          } else items.push(it);
        }
        if (!placed) items.push(...r.items);
        return { ...l, items };
      });
    } catch (err) {
      if (prevServings != null) {
        update((l) => ({ ...l, sources: l.sources.map((s) => (s.key === g.key ? { ...s, servings: prevServings } : s)) }));
      }
      toast.error(errorText(err, `Couldn't change the servings for ${g.title}. Try again.`));
    } finally {
      setServing((s) => {
        const { [g.key]: _drop, ...rest } = s;
        return rest;
      });
    }
  }

  return (
    <div className={[shared.page, styles.page].join(" ")}>
      <div className={shared.head}>
        <h1>Shopping list</h1>
        {total > 0 && (
          <Button variant="secondary" disabled={checked === 0} onClick={() => void clearChecked()}>
            Clear checked{checked > 0 ? ` (${checked})` : ""}
          </Button>
        )}
      </div>

      <form className={styles.addForm} onSubmit={(e) => void addItem(e)}>
        <Input
          aria-label="Add an item"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Add an item, like 2 lemons"
          autoComplete="off"
          enterKeyHint="done"
          disabled={!list}
        />
        <Button type="submit" variant="primary" icon={<Plus size={20} strokeWidth={1.75} />} disabled={!text.trim() || !list}>
          Add
        </Button>
      </form>

      {q.error && !list ? (
        <Banner tone="danger" title="Couldn't load your shopping list." action={<Button onClick={q.reload}>Try again</Button>}>
          {q.error.detail}
        </Banner>
      ) : !list ? (
        <div role="status" aria-label="Loading your shopping list" className={shared.skeletons}>
          <Skeleton height={22} width="40%" />
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} height={20} width={`${80 - i * 10}%`} />
          ))}
        </div>
      ) : total === 0 ? (
        <EmptyState
          icon={<ShoppingBasket size={24} strokeWidth={1.75} />}
          title="Nothing to buy yet"
          description="Add an item above, or open a recipe and choose Add to shopping list. Only you can see this list."
          action={<Link to="/recipes">Go to your recipes</Link>}
        />
      ) : (
        <>
          <p className={styles.progress} role="status">
            {checked} of {total} checked
          </p>
          {hasRecipeGroups && (
            <p className={styles.note}>
              Changing a recipe's servings updates its amounts. Lines you've edited keep your edits.
            </p>
          )}
          {groups.map((g) => (
            <section key={g.key || "manual"} className={styles.group} aria-labelledby={`sh-${g.key || "manual"}`}>
              <div className={styles.groupHead}>
                <h2 id={`sh-${g.key || "manual"}`} className={styles.groupTitle}>
                  {g.title}
                </h2>
                {g.key && g.servings != null && (
                  <Stepper
                    label={`Servings for ${g.title}`}
                    decreaseLabel={`Fewer servings of ${g.title}`}
                    increaseLabel={`More servings of ${g.title}`}
                    value={serving[g.key] ?? g.servings}
                    onChange={(n) => void changeServings(g, n)}
                    unit={(serving[g.key] ?? g.servings) === 1 ? "serving" : "servings"}
                  />
                )}
              </div>
              <ul className={styles.items}>
                {g.items.map((item) => (
                  <li key={item.id} className={styles.item} data-checked={item.checked}>
                    {editingId === item.id ? (
                      <form
                        className={styles.editForm}
                        onSubmit={(e) => {
                          e.preventDefault();
                          void saveEdit(item);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setEditingId(null);
                        }}
                      >
                        <Input aria-label={`Edit ${item.text}`} value={editText} onChange={(e) => setEditText(e.target.value)} autoFocus autoComplete="off" />
                        <IconButton type="submit" variant="primary" label="Save change" disabled={!editText.trim()} icon={<Check size={20} strokeWidth={1.75} />} />
                        <IconButton label="Cancel change" onClick={() => setEditingId(null)} icon={<X size={20} strokeWidth={1.75} />} />
                      </form>
                    ) : (
                      <>
                        <Checkbox
                          className={styles.check}
                          label={item.text}
                          hint={item.user_edited && item.source === "recipe" ? <span className={styles.edited}>Edited by you</span> : undefined}
                          checked={item.checked}
                          disabled={item.id < 0}
                          onChange={(e) => void toggle(item, e.target.checked)}
                        />
                        <IconButton
                          label={`Edit ${item.text}`}
                          disabled={item.id < 0}
                          icon={<Pencil size={20} strokeWidth={1.75} />}
                          onClick={() => {
                            setEditingId(item.id);
                            setEditText(item.text);
                          }}
                        />
                        <IconButton
                          label={`Remove ${item.text}`}
                          variant="danger"
                          disabled={item.id < 0}
                          icon={<Trash2 size={20} strokeWidth={1.75} />}
                          onClick={() => void remove(item)}
                        />
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
