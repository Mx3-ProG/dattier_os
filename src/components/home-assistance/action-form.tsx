"use client";
import { useHomeText } from "./preferences";
import { useState } from "react";
export type HomeField = {
  name: string;
  label: string;
  type?:
    | "text"
    | "number"
    | "email"
    | "date"
    | "datetime-local"
    | "time"
    | "checkbox"
    | "textarea"
    | "tags"
    | "select";
  value?: string | number | boolean;
  options?: { value: string; label: string }[];
  required?: boolean;
  min?: number;
  max?: number;
  step?: number;
};
export function HomeActionForm({
  action,
  fields,
  fixed = {},
  send,
  label = "Enregistrer",
  map,
}: {
  action: string;
  fields: HomeField[];
  fixed?: Record<string, unknown>;
  send: (payload: Record<string, unknown>) => Promise<unknown>;
  label?: string;
  map?: (p: Record<string, unknown>) => Record<string, unknown>;
}) {
  const t = useHomeText();

  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [ok, setOk] = useState(false);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        setError("");
        setOk(false);
        setBusy(true);
        try {
          const p: Record<string, unknown> = { action, ...fixed };
          for (const f of fields) {
            const v = fd.get(f.name);
            p[f.name] =
              f.type === "checkbox"
                ? v === "on"
                : f.type === "number"
                  ? Number(v)
                  : f.type === "tags"
                    ? String(v ?? "")
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean)
                    : f.type === "datetime-local"
                      ? new Date(String(v)).toISOString()
                      : String(v ?? "");
          }
          await send(map ? map(p) : p);
          setOk(true);
        } catch (e) {
          setError(e instanceof Error ? e.message : "Erreur");
        } finally {
          setBusy(false);
        }
      }}
    >
      {fields.map((f) => (
        <label key={f.name}>
          {t(f.label)}
          {f.type === "select" ? (
            <select
              name={f.name}
              defaultValue={String(f.value ?? "")}
              required={f.required}
            >
              {f.options?.map((o) => (
                <option key={o.value} value={o.value}>
                  {t(o.label)}
                </option>
              ))}
            </select>
          ) : f.type === "textarea" ? (
            <textarea
              name={f.name}
              defaultValue={String(f.value ?? "")}
              required={f.required}
              maxLength={f.max}
            />
          ) : f.type === "checkbox" ? (
            <input
              type="checkbox"
              name={f.name}
              defaultChecked={Boolean(f.value)}
            />
          ) : (
            <input
              name={f.name}
              type={f.type === "tags" ? "text" : (f.type ?? "text")}
              defaultValue={String(f.value ?? "")}
              required={f.required}
              min={f.min}
              max={f.max}
              step={f.step ?? (f.type === "number" ? "any" : undefined)}
            />
          )}
        </label>
      ))}
      <button disabled={busy}>{t(label)}</button>
      {error && <p role="alert">{error}</p>}
      {ok && <p role="status">{t("Enregistré.")}</p>}
    </form>
  );
}
