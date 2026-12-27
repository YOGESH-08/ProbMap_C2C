import { CATEGORIES, CATEGORY_KEYS, MAX_PHOTO_BYTES, SEVERITIES, type AssistResult, type Category, type IssueDetail, type Severity } from "@fixmyjilla/shared";
import { useMutation } from "@tanstack/react-query";
import { Camera, LocateFixed, Sparkles } from "lucide-react";
import { Suspense, lazy, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { ApiError, api, toForm } from "../lib/api.ts";
import { metres, percent } from "../lib/format.ts";
import { Arrive, DROP, m } from "../ui/motion.tsx";
import { ActionButton, ErrorNote, Field, Mark, Page, Photo, Spinner } from "../ui/kit.tsx";

const IssueMap = lazy(() => import("../ui/IssueMap.tsx").then((m) => ({ default: m.IssueMap })));
const SEVERITY_HINT: Record<Severity, string> = {
  low: "A nuisance",
  medium: "Gets in people's way",
  high: "Someone could be hurt",
};

export default function NewReport() {
  const navigate = useNavigate();
  const [photo, setPhoto] = useState<File | null>(null);
  const [at, setAt] = useState<{ lat: number; lng: number } | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lng: number }>();
  const [category, setCategory] = useState<Category | "">("");
  const [severity, setSeverity] = useState<Severity>("medium");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const touched = useRef(false);
  const requestId = useRef(crypto.randomUUID());

  const preview = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const { mutate: runAssist, ...assist } = useMutation({
    mutationFn: (v: { photo: File; lat: number; lng: number }) => api.post<AssistResult>("/issues/assist", toForm({ lat: v.lat, lng: v.lng }, v.photo)),
    onSuccess: (r) => {
      // Fill the category in, but never overrule a choice the person already made.
      if (r.suggestion && !touched.current) setCategory(r.suggestion.category);
    },
  });
  useEffect(() => {
    if (photo && at) runAssist({ photo, ...at });
  }, [photo, at, runAssist]);

  const submit = useMutation({
    mutationFn: () =>
      api.post<IssueDetail>("/issues", toForm({ title, description, category, severity, ...at!, clientRequestId: requestId.current }, photo!)),
    onSuccess: (issue) => navigate(`/reports/${issue.id}`, { replace: true, state: { filed: true } }),
  });
  const fields = submit.error instanceof ApiError ? submit.error.fields : {};

  const choose = (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_PHOTO_BYTES) return setProblem("That photo is over 8 MB. Choose a smaller one.");
    setProblem(null);
    setPhoto(file);
  };
  const locate = () =>
    new Promise<void>((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          const here = { lat: coords.latitude, lng: coords.longitude };
          setAt(here);
          setFocus(here);
          resolve();
        },
        () => reject(new ApiError(0, "Your location is not available. Tap the map instead.")),
        { enableHighAccuracy: true, timeout: 10_000 },
      ),
    );
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!photo) return setProblem("Add a photo of the problem.");
    if (!at) return setProblem("Mark where it is on the map.");
    if (!category) return setProblem("Choose what kind of problem it is.");
    setProblem(null);
    submit.mutate();
  };
  const duplicates = assist.data?.duplicates ?? [];

  return (
    <Page title="Report a problem">
      <form onSubmit={send} className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2" noValidate>
        <div className="space-y-5">
          <div>
            <span className="label">Photo</span>
            <label className="sheet flex min-h-52 cursor-pointer flex-col items-center justify-center overflow-hidden border-dashed text-center focus-within:outline-2 focus-within:outline-mark">
              {preview ? (
                <span className="relative block w-full">
                  <m.img key={preview} src={preview} alt="The photo you chose" className="max-h-80 w-full object-contain" initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={DROP} />
                  {assist.isPending && <span className="scan" aria-hidden />}
                </span>
              ) : (
                <span className="p-6"><Camera className="mx-auto mb-2" aria-hidden /><b>Take or choose a photo</b><br />
                  <span className="text-sm text-muted">Faces are blurred and location data is removed before anyone sees it.</span></span>
              )}
              <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label="Photo" onChange={(e) => choose(e.target.files?.[0])} />
            </label>
          </div>
          <div>
            <div className="mb-1 flex items-end justify-between gap-2">
              <span className="label mb-0">Where is it?</span>
              <ActionButton action={locate}><LocateFixed size={17} aria-hidden /> Use my location</ActionButton>
            </div>
            <Suspense fallback={<Spinner label="Loading map" />}>
              <IssueMap onPick={setAt} picked={at} center={focus} zoom={focus ? 16 : 11.3} className="h-72 overflow-hidden rounded-md border border-line" />
            </Suspense>
            <p className={`mt-1 text-sm ${assist.data && !assist.data.district ? "text-bad" : "text-muted"}`}>
              {!at ? "Tap the map to mark the spot." : assist.data ? (assist.data.district ? `In ${assist.data.district.name}` : "This spot is outside the area we cover.") : "Spot marked. Tap elsewhere to move it."}
            </p>
          </div>
        </div>

        <div className="space-y-5">
          <div aria-live="polite" className="empty:-mb-5">
            {assist.isPending && <div className="sheet"><Spinner label="Looking at your photo" /></div>}
            {assist.data && !assist.data.available && <p className="sheet p-3 text-muted">Photo suggestions are unavailable right now. Choose a category yourself.</p>}
            {assist.data?.available && !assist.data.suggestion && <p className="sheet p-3 text-muted">The photo is not clear enough for a suggestion. Choose a category yourself.</p>}
            {assist.data?.suggestion && (
              <p className="sheet flex items-center gap-2 p-3">
                <Sparkles size={17} className="shrink-0" aria-hidden />
                <span>Looks like <b>{CATEGORIES[assist.data.suggestion.category].label.toLowerCase()}</b> ({percent(assist.data.suggestion.confidence)} sure). Change it if that is wrong.</span>
              </p>
            )}
          </div>
          <Arrive show={duplicates.length > 0}>
            <section className="rounded-md border-2 border-mark bg-mark-soft p-3">
              <h2>Has someone already reported this?</h2>
              <p className="mb-3 text-sm">Confirming an existing report moves it up the queue faster than filing a second one.</p>
              {duplicates.map((d) => (
                <div key={d.id} className="mb-2 flex items-center gap-3 last:mb-0">
                  <Photo url={d.photoUrl} alt="" className="size-14 rounded-sm" />
                  <div className="min-w-0 flex-1">
                    <Link to={`/reports/${d.id}`} className="block truncate font-semibold underline">{d.title}</Link>
                    <span className="text-sm">{metres(d.distanceM)} away</span>
                  </div>
                  <ActionButton action={async () => { await api.post(`/issues/${d.id}/support`); navigate(`/reports/${d.id}`); }}>Same one</ActionButton>
                </div>
              ))}
            </section>
          </Arrive>
          <fieldset>
            <legend className="label">What is it?</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {CATEGORY_KEYS.map((c) => (
                <label key={c} className={`btn justify-start px-2.5 has-focus-visible:outline-2 has-focus-visible:outline-mark ${category === c ? "border-ink ring-1 ring-ink" : ""}`}>
                  <input type="radio" name="category" className="sr-only" checked={category === c} onChange={() => { touched.current = true; setCategory(c); }} />
                  <Mark category={c} /> {CATEGORIES[c].label}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="label">How serious is it?</legend>
            <div className="grid grid-cols-3 gap-2">
              {SEVERITIES.map((s) => (
                <label key={s} className={`btn flex-col gap-0 py-2 text-center whitespace-normal has-focus-visible:outline-2 has-focus-visible:outline-mark ${severity === s ? "border-ink ring-1 ring-ink" : ""}`}>
                  <input type="radio" name="severity" className="sr-only" checked={severity === s} onChange={() => setSeverity(s)} />
                  <span className="capitalize">{s}</span>
                  <span className="text-xs font-normal text-muted">{SEVERITY_HINT[s]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="Title" error={fields.title}>
            {(p) => <input {...p} className="field" maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Deep pothole outside the school gate" />}
          </Field>
          <Field label="Details" error={fields.description} hint="What should the crew know before they arrive?">
            {(p) => <textarea {...p} className="field" maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />}
          </Field>
          {problem && <p role="alert" className="font-semibold text-bad">{problem}</p>}
          {submit.isError && <ErrorNote error={submit.error} />}
          <button className="btn btn-mark w-full" disabled={submit.isPending}>{submit.isPending ? "Sending report" : "Send report"}</button>
        </div>
      </form>
    </Page>
  );
}
