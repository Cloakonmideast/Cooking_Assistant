import { useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { ApiError } from "../api/client";
import { useAuth } from "../auth";
import { Banner, Button, Field, IconButton, Input } from "../components/ui";
import { AuthLayout } from "./AuthLayout";
import styles from "./AuthLayout.module.css";

export default function SignIn() {
  const location = useLocation();
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [touched, setTouched] = useState({ email: false, password: false });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const emailError = !email.trim()
    ? "Enter the email you signed up with."
    : !/^\S+@\S+\.\S+$/.test(email.trim())
      ? "That doesn't look like an email address. Check for a missing @ or dot."
      : null;
  const passwordError = !password ? "Enter your password." : null;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setTouched({ email: true, password: true });
    setFormError(null);
    if (emailError || passwordError) return;
    setBusy(true);
    try {
      await signIn(email.trim(), password);
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.status === 401) setFormError("That email and password don't match an account.");
      else if (err instanceof ApiError) setFormError(err.detail);
      else setFormError("Something went wrong signing you in. Try again.");
    }
  }

  return (
    <AuthLayout
      title="Sign in"
      footer={
        <>
          New here? <Link to="/signup" state={location.state}>Create an account</Link>
        </>
      }
    >
      <form className={styles.form} onSubmit={onSubmit} noValidate>
        {formError && <Banner tone="danger">{formError}</Banner>}
        <Field label="Email" error={touched.email ? emailError : null} required>
          <Input
            type="email"
            name="email"
            autoComplete="username"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, email: true }))}
          />
        </Field>
        <Field label="Password" error={touched.password ? passwordError : null} required>
          <Input
            type={show ? "text" : "password"}
            name="password"
            autoComplete="current-password"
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
          {busy ? "Signing in" : "Sign in"}
        </Button>
      </form>
    </AuthLayout>
  );
}
