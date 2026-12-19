import { useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { ApiError } from "../api/client";
import { useAuth } from "../auth";
import { Banner, Button, Field, IconButton, Input } from "../components/ui";
import { AuthLayout } from "./AuthLayout";
import styles from "./AuthLayout.module.css";

export default function SignUp() {
  const location = useLocation();
  const { signUp } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [touched, setTouched] = useState({ email: false, password: false });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [emailTaken, setEmailTaken] = useState(false);

  const emailError = emailTaken
    ? "That email already has an account. Sign in instead, or use a different email."
    : !email.trim()
      ? "Enter an email address. It is how you sign in."
      : !/^\S+@\S+\.\S+$/.test(email.trim())
        ? "That doesn't look like an email address. Check for a missing @ or dot."
        : null;
  const passwordError = password.length < 8 ? `Use at least 8 characters (you have ${password.length}).` : null;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setTouched({ email: true, password: true });
    setFormError(null);
    if (emailError || passwordError) return;
    setBusy(true);
    try {
      await signUp(email.trim(), password, name);
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.status === 409) setEmailTaken(true);
      else if (err instanceof ApiError) setFormError(err.detail);
      else setFormError("Something went wrong creating your account. Try again.");
    }
  }

  return (
    <AuthLayout
      title="Create your account"
      footer={
        <>
          Already have an account? <Link to="/signin" state={location.state}>Sign in</Link>
        </>
      }
    >
      <form className={styles.form} onSubmit={onSubmit} noValidate>
        {formError && <Banner tone="danger">{formError}</Banner>}
        <Field label="Your name" hint="Optional. Shown on your profile.">
          <Input name="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Email" error={touched.email ? emailError : null} required>
          <Input
            type="email"
            name="email"
            autoComplete="username"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setEmailTaken(false);
            }}
            onBlur={() => setTouched((t) => ({ ...t, email: true }))}
          />
        </Field>
        <Field label="Password" hint="At least 8 characters." error={touched.password ? passwordError : null} required>
          <Input
            type={show ? "text" : "password"}
            name="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, password: true }))}
            trailing={
              <IconButton
                label={show ? "Hide password" : "Show password"}
                pressed={show}
                icon={show ? <EyeOff size={22} strokeWidth={1.75} /> : <Eye size={22} strokeWidth={1.75} />}
                onClick={() => setShow((s) => !s)}
              />
            }
          />
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={busy} fullWidth>
          {busy ? "Creating account" : "Create account"}
        </Button>
      </form>
    </AuthLayout>
  );
}
