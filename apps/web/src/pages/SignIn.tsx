import type { SessionUser } from "@fixmyjilla/shared";
import { useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { ApiError } from "../lib/api.ts";
import { useConfig, useSession } from "../lib/session.tsx";
import { ActionButton, ErrorNote, Field } from "../ui/kit.tsx";

export default function SignIn() {
  const { signIn, register } = useSession();
  const { data: config } = useConfig();
  const navigate = useNavigate();
  const { state } = useLocation() as { state: { from?: string } | null };
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ fullName: "", email: "", password: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const fields = error instanceof ApiError ? error.fields : {};

  const enter = (user: SessionUser) => navigate(state?.from ?? (user.role === "citizen" ? "/map" : "/desk"), { replace: true });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      enter(await (creating ? register(form) : signIn(form)));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  const bind = (k: keyof typeof form) => ({ value: form[k], onChange: (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value }) });

  return (
    <main className="mx-auto w-full max-w-md px-4 py-10">
      <h1 className="mb-5">{creating ? "Create an account" : "Sign in"}</h1>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {creating && <Field label="Name" error={fields.fullName} hint="Only your first name is shown in public.">{(p) => <input {...p} {...bind("fullName")} className="field" autoComplete="name" />}</Field>}
        <Field label="Email" error={fields.email}>{(p) => <input {...p} {...bind("email")} type="email" className="field" autoComplete="email" />}</Field>
        <Field label="Password" error={fields.password} hint={creating ? "At least 10 characters." : undefined}>
          {(p) => <input {...p} {...bind("password")} type="password" className="field" autoComplete={creating ? "new-password" : "current-password"} />}
        </Field>
        {error !== null && <ErrorNote error={error} />}
        <button className="btn btn-primary w-full" disabled={busy}>{creating ? "Create account" : "Sign in"}</button>
      </form>
      <button className="btn btn-quiet mt-2 w-full" onClick={() => { setCreating(!creating); setError(null); }}>{creating ? "I already have an account" : "Create an account"}</button>
      {config && config.demoAccounts.length > 0 && (
        <section className="mt-6 border-t border-line pt-5">
          <h2 className="mb-1">Look around the demo</h2>
          <p className="mb-3 text-sm text-muted">Each role sees a different side of the app. The data is made up.</p>
          <div className="grid grid-cols-2 gap-2 [&_.btn]:w-full [&>span]:w-full">
            {config.demoAccounts.map((a) => <ActionButton key={a.email} action={async () => enter(await signIn(a))}>{a.label}</ActionButton>)}
          </div>
        </section>
      )}
    </main>
  );
}
