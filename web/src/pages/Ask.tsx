import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { getActiveCook, askQuestion } from "../api/client";
import type { Answer, Citation } from "../api/types";
import { useAsync } from "../api/useAsync";
import { errorText } from "../components/book/util";
import shared from "../components/book/shared.module.css";
import { Banner, Button, Checkbox, Field, SkeletonLines, Textarea } from "../components/ui";
import styles from "./Ask.module.css";

function where(c: Citation): string {
  switch (c.kind) {
    case "step":
      return c.number != null ? `step ${c.number}` : "a step";
    case "prep":
      return c.number != null ? `prep ${c.number}` : "prep";
    case "ingredients":
      return "ingredients";
    case "notes":
      return "notes";
    default:
      return "title";
  }
}

function communityCitation(c: Citation): string {
  const anchor = c.kind === "ingredients" ? "#ingredients" :
    (c.kind === "step" || c.kind === "prep") && c.number != null ? `#${c.kind}-${c.number}` : "";
  return `/community/${c.post_id}${anchor}`;
}

export default function Ask() {
  const [params] = useSearchParams();
  const cookParam = Number(params.get("cook"));
  const activeQ = useAsync(() => getActiveCook(), []);
  const active = activeQ.data?.cook ?? null;

  const [question, setQuestion] = useState("");
  const [useCook, setUseCook] = useState(Number.isInteger(cookParam) && cookParam > 0);
  const [community, setCommunity] = useState(params.get("source") === "community");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [result, setResult] = useState<{ question: string; answer: Answer; community: boolean } | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  const cookId = Number.isInteger(cookParam) && cookParam > 0 ? cookParam : active?.id;
  const cookTitle = active && active.id === cookId ? active.title : null;

  useEffect(() => {
    if (result) resultRef.current?.focus();
  }, [result]);

  async function ask(e: FormEvent) {
    e.preventDefault();
    const text = question.trim();
    if (!text) {
      setFieldError("Type a question first, like \"how long does the dal simmer?\"");
      return;
    }
    setFieldError(null);
    await run(text);
  }

  async function run(text: string) {
    setError(null);
    setAsking(true);
    try {
      const answer = await askQuestion(text, !community && useCook && cookId ? cookId : undefined, community);
      setResult({ question: text, answer, community });
    } catch (err) {
      setError(errorText(err, "Couldn't get an answer. Try again."));
    } finally {
      setAsking(false);
    }
  }

  const grounded = result ? result.answer.grounded && result.answer.citations.length > 0 : false;

  return (
    <div className={[shared.page, styles.page].join(" ")}>
      <h1>Ask your recipes</h1>
      <p className={shared.muted}>
        {community ? "Search published community recipes and see links to the source." :
          "Search your recipe book and see where each answer came from."}
      </p>

      <form className={styles.form} onSubmit={(e) => void ask(e)} noValidate>
        <Field label="Your question" error={fieldError}>
          <Textarea
            rows={2}
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value);
              if (fieldError) setFieldError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder="Which recipes use cumin seeds?"
            disabled={asking}
          />
        </Field>
        <Checkbox label="Search Community Recipes" checked={community} onChange={(e) => setCommunity(e.target.checked)} disabled={asking} />
        {!community && cookId && cookTitle && (
          <Checkbox
            label={`Include what I'm cooking now: ${cookTitle}`}
            hint="Answers can then use the changes you've made to that recipe."
            checked={useCook}
            onChange={(e) => setUseCook(e.target.checked)}
            disabled={asking}
          />
        )}
        <div>
          <Button type="submit" variant="primary" loading={asking}>
            {asking ? "Looking through your recipes" : "Ask"}
          </Button>
        </div>
      </form>

      {asking && (
        <div role="status" aria-label="Looking through your recipes">
          <SkeletonLines lines={4} />
        </div>
      )}
      {error && !asking && (
        <Banner tone="danger" title="Couldn't answer that." action={<Button onClick={() => void run(question.trim())}>Try again</Button>}>
          {error}
        </Banner>
      )}

      {result && !asking && (
        <div className={styles.answer} ref={resultRef} tabIndex={-1} aria-live="polite">
          <p className={styles.question}>You asked: {result.question}</p>
          {grounded ? (
            <>
              <h2>Answer</h2>
              <p className={styles.text}>{result.answer.answer}</p>
              {result.answer.used_working_copy && (
                <p className={shared.muted}>This answer used your changes to the recipe you're cooking.</p>
              )}
              <section className={shared.section} aria-labelledby="ask-src">
                <h2 id="ask-src">Where this came from</h2>
                <ul className={styles.cites}>
                  {result.answer.citations.map((c, i) => (
                    <li key={i} className={styles.cite}>
                      {c.post_id != null ? (
                        <Link to={communityCitation(c)} className={styles.citeLink}>{c.title}, {where(c)}</Link>
                      ) : c.recipe_id != null ? (
                        <Link to={`/recipes/${c.recipe_id}`} className={styles.citeLink}>
                          {c.title}, {where(c)}
                        </Link>
                      ) : (
                        <span className={styles.citeLink}>
                          {c.title}, {where(c)} (the recipe you're cooking now)
                        </span>
                      )}
                      {c.text && <p className={styles.quote}>{c.text}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            </>
          ) : (
            <div className={styles.none}>
              <h2>{result.community ? "I couldn't find that in Community Recipes" : "I couldn't find that in your recipes"}</h2>
              {result.answer.answer && <p className={styles.text}>{result.answer.answer}</p>}
              <p className={shared.muted}>{result.community ? <Link to="/community">Browse Community Recipes</Link> :
                <>Try different words, or <Link to="/recipes/new">add the recipe</Link> or <Link to="/recipes/import">import it</Link> first.</>}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
