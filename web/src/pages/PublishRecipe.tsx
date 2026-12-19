import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { previewPublication, publishRecipe, type PublishPreview } from "../api/community";
import { useAsync } from "../api/useAsync";
import { errorText, plural } from "../components/book/util";
import { Banner, Button, Checkbox, Field, Input, SkeletonLines } from "../components/ui";
import { PublicRecipeBody } from "./Community";
import shared from "../components/book/shared.module.css";
import styles from "./Community.module.css";

export default function PublishRecipe() {
  const id = Number(useParams().id);
  const result = useAsync((signal) => previewPublication(id, signal), [id]);
  return <div className={[shared.page, styles.page].join(" ")}>
    <Link to={`/recipes/${id}`}>Back to your recipe</Link>
    <h1>Preview your public recipe</h1>
    {result.loading ? <SkeletonLines lines={5} /> : result.error ? <Banner tone="danger">{result.error.detail}</Banner> :
      result.data && <PublicationForm key={id} id={id} preview={result.data} reload={result.reload} />}
  </div>;
}

function PublicationForm({ id, preview, reload }: { id: number; preview: PublishPreview; reload(): void }) {
  const navigate = useNavigate();
  const [tags, setTags] = useState(preview.tags.join(", "));
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!file) { setPreviewUrl(null); return; }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData();
    form.set("version", String(preview.version));
    form.set("public_author", preview.author);
    form.set("tags", tags);
    form.set("remove_photo", String(remove));
    if (file) form.set("photo_file", file);
    try { navigate(`/community/${(await publishRecipe(id, form)).id}`); }
    catch (err) { setError(errorText(err, "Couldn't publish this recipe.")); }
    finally { setBusy(false); }
  }

  const image = previewUrl ?? (preview.has_photo && !remove ? `/api/community/recipes/${id}/photo` : null);
  return <>
    <p>Anyone with the link can view this recipe. Your profile and private recipe notes stay private.</p>
    {preview.published && <p>The current public version stays live until you select Update public recipe.</p>}
    <section className={styles.group} aria-label="Public preview">
      <h2>{preview.title}</h2>
      <p className={shared.muted}>By {preview.author} · {plural(preview.servings, "serving")}</p>
      {image && <img className={styles.photo} src={image} alt={preview.title} />}
      <PublicRecipeBody recipe={preview} />
    </section>
    <form className={styles.form} onSubmit={(event) => void submit(event)}>
      <Field label="Tags" hint="Separate with commas. Examples: vegetarian, quick meals.">
        <Input value={tags} maxLength={250} onChange={(event) => setTags(event.target.value)} />
      </Field>
      <label>Photo (optional) <input className={styles.file} type="file" accept="image/jpeg,image/png,image/webp"
        onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
      {preview.has_photo && !file && <Checkbox label="Remove the current photo" checked={remove} onChange={(event) => setRemove(event.target.checked)} />}
      {error && <Banner tone="danger" action={<Button onClick={reload}>Reload preview</Button>}>{error}</Banner>}
      <div className={styles.actions}><Button type="submit" variant="primary" loading={busy}>{preview.published ? "Update public recipe" : "Publish recipe"}</Button></div>
    </form>
  </>;
}
