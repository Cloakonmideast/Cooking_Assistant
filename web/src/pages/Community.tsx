import { useEffect, useState, type FormEvent } from "react";
import { Link, Outlet, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth";
import { useAsync } from "../api/useAsync";
import { addComment, cookCommunity, copyCommunity, deleteComment, editComment, getCommunity, listCommunity,
  listReports, reactToPost, reportComment, resolveReport, unpublishPost,
  type CommunityComment, type CommunityDetail, type PublicRecipe } from "../api/community";
import { LinkButton } from "../components/book/LinkButton";
import { IngredientLines, StepList, WarningBanner } from "../components/book/RecipeParts";
import { errorText, plural } from "../components/book/util";
import { Banner, Button, Chip, Dialog, Field, Input, SkeletonLines, Textarea } from "../components/ui";
import { AppShell } from "../layout/AppShell";
import shared from "../components/book/shared.module.css";
import styles from "./Community.module.css";

export function CommunityLayout() {
  const { user } = useAuth();
  return user?.onboarded ? <AppShell><Outlet /></AppShell> : (
    <div className={styles.publicShell}>
      <header className={styles.publicHeader}><Link to="/community">Cooking Assistant</Link><LinkButton to="/signin">Sign in</LinkButton></header>
      <main><Outlet /></main>
    </div>
  );
}

function Paging({ page, more, onPage }: { page: number; more: boolean; onPage(page: number): void }) {
  if (page === 1 && !more) return null;
  return <div className={styles.actions}>
    <Button disabled={page === 1} onClick={() => onPage(page - 1)}>Previous page</Button>
    <Button disabled={!more} onClick={() => onPage(page + 1)}>Next page</Button>
  </div>;
}

export function CommunityDirectory() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const tag = params.get("tag") ?? "";
  const page = Math.max(1, Math.min(1000, Number(params.get("page")) || 1));
  const results = useAsync((signal) => listCommunity(query, tag, page, signal), [query, tag, page]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setParams({ q: String(values.get("q") ?? "").trim(), tag: String(values.get("tag") ?? "").trim() });
  }

  return <div className={[shared.page, styles.page].join(" ")}>
    <h1>Community Recipes</h1>
    <div className={styles.actions}>
      {user?.onboarded && <LinkButton to="/ask?source=community">Ask Community Recipes</LinkButton>}
      {user?.community_moderator && <LinkButton to="/community/moderation">Moderate comments</LinkButton>}
    </div>
    <form key={`${query}:${tag}`} className={styles.search} onSubmit={search}>
      <Field label="Search recipes"><Input name="q" defaultValue={query} maxLength={200} placeholder="Dish or ingredient" /></Field>
      <Field label="Filter by tag"><Input name="tag" defaultValue={tag} maxLength={30} placeholder="e.g. quick meals" /></Field>
      <Button type="submit" variant="primary">Search</Button>
    </form>
    {results.loading ? <SkeletonLines lines={4} /> : results.error ? <Banner tone="danger">{results.error.detail}</Banner> :
      <>
        {!results.data?.posts.length && <p>{query || tag ? "No recipes match. Try another dish or tag." : "No recipes have been published yet."}</p>}
        <ul className={styles.list}>
          {results.data?.posts.map((post) => <li key={post.id} className={styles.row}>
            <div className={styles.listing}>
              {post.photo_url && <img className={styles.thumb} src={post.photo_url} alt="" loading="lazy" />}
              <div className={styles.group}>
                <h2><Link to={`/community/${post.id}`}>{post.title}</Link></h2>
                <p className={shared.muted}>By {post.author} · {post.made_count} made it · {plural(post.like_count, "like")}</p>
                <div className={styles.actions}>{post.tags.map((value) => <Link key={value} to={{ search: new URLSearchParams({ q: query, tag: value }).toString() }}><Chip>{value}</Chip></Link>)}</div>
              </div>
            </div>
          </li>)}
        </ul>
        <Paging page={page} more={Boolean(results.data?.has_more)} onPage={(next) => setParams({ q: query, tag, page: String(next) })} />
      </>}
  </div>;
}

export function PublicRecipeBody({ recipe }: { recipe: PublicRecipe }) {
  return <div className={styles.body}>
    {recipe.attribution && <p>Based on <Link to={`/community/${recipe.attribution.post_id}`}>{recipe.attribution.title}</Link> by {recipe.attribution.author}.</p>}
    <section id="ingredients" className={styles.destination}><h2>Ingredients</h2><IngredientLines lines={recipe.ingredient_lines} /></section>
    {recipe.prep.length > 0 && <section id="prep" className={styles.destination}><h2>Prep</h2><StepList steps={recipe.prep} label="Prep" anchorPrefix="prep" /></section>}
    <section id="steps" className={styles.destination}><h2>Method</h2><StepList steps={recipe.steps} label="Method" anchorPrefix="step" /></section>
  </div>;
}

export function CommunityRecipe() {
  const id = Number(useParams().id);
  return <RecipeScreen key={id} id={id} />;
}

function RecipeScreen({ id }: { id: number }) {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const result = useAsync((signal) => getCommunity(id, page, signal), [id, page, user?.id]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [body, setBody] = useState("");
  const [copied, setCopied] = useState(false);
  const post = result.data;

  useEffect(() => {
    if (post && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [post, location.hash]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try { await action(); }
    catch (err) { setError(errorText(err, "Couldn't complete that action. Try again.")); }
    finally { setBusy(false); }
  }

  if (result.error) return <div className={[shared.page, styles.page].join(" ")}><h1>Recipe unavailable</h1><p>{result.error.detail}</p><Link to="/community">Browse Community Recipes</Link></div>;
  if (!post) return <div className={styles.page}><SkeletonLines lines={5} /></div>;
  const back = { from: location.pathname };
  const ready = Boolean(user?.onboarded);
  const canContinue = user ? "/onboarding" : "/signin";

  async function feedback(made: boolean, liked: boolean) {
    await reactToPost(id, made, liked);
    result.reload();
  }

  return <div className={[shared.page, styles.page].join(" ")}>
    <Link to="/community">Community Recipes</Link>
    <h1>{post.title}</h1>
    <p className={shared.muted}>By {post.author} · {plural(post.servings, "serving")} · {post.made_count} made it · {plural(post.like_count, "like")}</p>
    {post.tags.length > 0 && <div className={styles.actions}>{post.tags.map((tag) => <Chip key={tag}>{tag}</Chip>)}</div>}
    {post.photo_url && <img className={styles.photo} src={`${post.photo_url}?v=${post.revision}`} alt={post.title} />}
    <WarningBanner warnings={post.warnings} />
    <div className={styles.actions}>
      {typeof navigator.clipboard?.writeText === "function" && <Button disabled={busy} onClick={() => void run(async () => {
        await navigator.clipboard.writeText(new URL(location.pathname, window.location.origin).href);
        setCopied(true);
      })}>Copy recipe link</Button>}
      {ready ? <>
        <Button variant="primary" disabled={busy} onClick={() => void run(async () => navigate(`/cook/${(await cookCommunity(id)).id}`))}>Cook this</Button>
        <Button disabled={busy} onClick={() => void run(async () => navigate(`/recipes/${(await copyCommunity(id)).recipe_id}`))}>Save a copy</Button>
        <Button aria-pressed={post.made} disabled={busy || result.loading} onClick={() => void run(() => feedback(!post.made, false))}>I made this</Button>
        {post.made && <Button aria-pressed={post.liked} disabled={busy || result.loading} onClick={() => void run(() => feedback(true, !post.liked))}>Liked it</Button>}
        {post.is_owner && <Button variant="danger" onClick={() => setConfirm(true)}>Unpublish</Button>}
      </> : <LinkButton variant="primary" to={canContinue} state={back}>{user ? "Finish setup to cook" : "Sign in to cook or comment"}</LinkButton>}
    </div>
    {copied && <p role="status">Recipe link copied.</p>}
    {error && <Banner tone="danger">{error}</Banner>}
    <PublicRecipeBody recipe={post} />
    <section className={styles.group} aria-labelledby="community-comments">
      <h2 id="community-comments">Comments ({post.comment_count})</h2>
      {ready && <form className={styles.form} onSubmit={(event) => {
        event.preventDefault();
        void run(async () => { await addComment(id, body); setBody(""); setPage(1); result.reload(); });
      }}>
        <Field label="Leave a comment"><Textarea rows={3} value={body} maxLength={2000} onChange={(event) => setBody(event.target.value)} /></Field>
        <div><Button type="submit" disabled={busy || !body.trim()}>Post comment</Button></div>
      </form>}
      <ul className={styles.list}>{post.comments.map((comment) => <CommentRow key={comment.id} post={post} comment={comment} signedIn={ready} refresh={result.reload} />)}</ul>
      <Paging page={page} more={post.has_more_comments} onPage={setPage} />
    </section>
    <Dialog open={confirm} onClose={() => setConfirm(false)} title="Unpublish this recipe?" tone="danger"
      actions={<><Button onClick={() => setConfirm(false)}>Cancel</Button><Button variant="danger" disabled={busy}
        onClick={() => void run(async () => { await unpublishPost(id); navigate("/community", { replace: true }); })}>Unpublish recipe</Button></>}>
      <p>This removes the public recipe. Cooks can still use copies they already saved.</p>
      {error && <Banner tone="danger">{error}</Banner>}
    </Dialog>
  </div>;
}

function CommentRow({ post, comment, signedIn, refresh }: { post: CommunityDetail; comment: CommunityComment; signedIn: boolean; refresh(): void }) {
  const [mode, setMode] = useState<"edit" | "report" | "delete" | null>(null);
  const [body, setBody] = useState(comment.body);
  const [reason, setReason] = useState<"spam" | "abuse" | "unsafe advice" | "other">("spam");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit() {
    setBusy(true);
    setError("");
    try {
      if (mode === "report") {
        await reportComment(post.id, comment.id, reason);
        setMessage("Report sent.");
      } else {
        if (mode === "edit") await editComment(post.id, comment.id, body);
        else await deleteComment(post.id, comment.id);
        refresh();
      }
      setMode(null);
    } catch (err) { setError(errorText(err, "Couldn't update this comment.")); }
    finally { setBusy(false); }
  }

  return <li className={styles.row}>
    <div><strong>{comment.author}</strong> <span className={shared.muted}>{comment.edited_at ? " · Edited" : ""}</span></div>
    <p className={styles.comment}>{comment.body}</p>
    {message && <p role="status">{message}</p>}
    <div className={styles.actions}>
      {comment.can_edit ? <><Button variant="ghost" onClick={() => { setBody(comment.body); setMode("edit"); }}>Edit comment</Button>
        <Button variant="ghost" onClick={() => setMode("delete")}>Delete comment</Button></> :
        signedIn && !message && <Button variant="ghost" onClick={() => setMode("report")}>Report comment</Button>}
    </div>
    <Dialog open={Boolean(mode)} onClose={() => { setError(""); setMode(null); }}
      title={mode === "edit" ? "Edit comment" : mode === "report" ? "Report comment" : "Delete comment?"}
      actions={<><Button onClick={() => { setError(""); setMode(null); }}>Cancel</Button>
        <Button variant={mode === "delete" ? "danger" : "primary"} disabled={busy || (mode === "edit" && !body.trim())}
          onClick={() => void submit()}>{mode === "edit" ? "Save comment" : mode === "report" ? "Send report" : "Delete"}</Button></>}>
      {mode === "edit" && <Field label="Comment"><Textarea value={body} maxLength={2000} onChange={(event) => setBody(event.target.value)} /></Field>}
      {mode === "report" && <label>Reason <select className={styles.select} value={reason} onChange={(event) => setReason(event.target.value as typeof reason)}>
        <option value="spam">Spam</option><option value="abuse">Abuse</option><option value="unsafe advice">Unsafe advice</option><option value="other">Other</option>
      </select></label>}
      {mode === "delete" && <p>This removes your comment from the recipe.</p>}
      {error && <Banner tone="danger">{error}</Banner>}
    </Dialog>
  </li>;
}

export function CommunityModeration() {
  const result = useAsync(listReports);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function resolve(id: number, action: "hide" | "dismiss") {
    setBusy(true);
    setError("");
    try { await resolveReport(id, action); result.reload(); }
    catch (err) { setError(errorText(err, "Couldn't resolve this report.")); }
    finally { setBusy(false); }
  }
  return <div className={[shared.page, styles.page].join(" ")}>
    <Link to="/community">Community Recipes</Link><h1>Comment reports</h1>
    {(error || result.error) && <Banner tone="danger">{error || result.error?.detail}</Banner>}
    {result.loading ? <SkeletonLines lines={3} /> : result.data?.reports.length === 0 && <p>No pending reports.</p>}
    <ul className={styles.list}>{result.data?.reports.map((report) => <li className={styles.row} key={report.id}>
      <p><strong>{report.reason}</strong> · {report.author} · <Link to={`/community/${report.post_id}`}>View recipe</Link></p>
      <p className={styles.comment}>{report.body}</p>
      <div className={styles.actions}><Button disabled={busy || result.loading} onClick={() => void resolve(report.id, "dismiss")}>Dismiss report</Button>
        <Button variant="danger" disabled={busy || result.loading} onClick={() => void resolve(report.id, "hide")}>Hide comment</Button></div>
    </li>)}</ul>
  </div>;
}
