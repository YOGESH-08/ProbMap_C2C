import type { Person } from "@fixmyjilla/shared";
import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { ApiError, api } from "../lib/api.ts";
import { useConfig } from "../lib/session.tsx";
import { ActionButton, Empty, ErrorNote, Field, Page, Spinner } from "../ui/kit.tsx";

const BLANK = { fullName: "", email: "", password: "", districtId: "" };

export default function Staff() {
  const { data: config } = useConfig();
  const staff = useQuery({ queryKey: ["staff"], queryFn: () => api.get<Person[]>("/staff") });
  const [form, setForm] = useState(BLANK);
  const [error, setError] = useState<unknown>(null);
  const fields = error instanceof ApiError ? error.fields : {};
  const bind = (k: keyof typeof BLANK) => ({ value: form[k], onChange: (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value }) });
  const add = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.post("/staff", { ...form, districtId: Number(form.districtId) });
      setForm(BLANK);
      setError(null);
      await staff.refetch();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <Page title="District admins">
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1.5fr_1fr]">
        <ul className="sheet divide-y divide-line">
          {staff.isPending && <Spinner />}
          {staff.isError && <ErrorNote error={staff.error} retry={() => staff.refetch()} />}
          {staff.data?.length === 0 && <Empty title="No district admins yet" />}
          {staff.data?.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div><b>{p.fullName}</b><p className="text-sm break-all text-muted">{p.districtName}, {p.email}</p></div>
              <ActionButton confirm={`Remove access for ${p.fullName}? They are signed out at once.`} action={async () => { await api.delete(`/staff/${p.id}`); await staff.refetch(); }}>Remove access</ActionButton>
            </li>
          ))}
        </ul>
        <form onSubmit={add} className="sheet space-y-4 p-4" noValidate>
          <h2>Add an admin</h2>
          <Field label="Name" error={fields.fullName}>{(p) => <input {...p} {...bind("fullName")} className="field" />}</Field>
          <Field label="Email" error={fields.email}>{(p) => <input {...p} {...bind("email")} type="email" className="field" />}</Field>
          <Field label="Starting password" error={fields.password} hint="At least 10 characters.">{(p) => <input {...p} {...bind("password")} type="password" autoComplete="new-password" className="field" />}</Field>
          <Field label="District" error={fields.districtId}>
            {(p) => <select {...p} {...bind("districtId")} className="field"><option value="">Choose a district</option>{config?.districts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
          </Field>
          {error !== null && <ErrorNote error={error} />}
          <button className="btn btn-primary">Add admin</button>
        </form>
      </div>
    </Page>
  );
}
