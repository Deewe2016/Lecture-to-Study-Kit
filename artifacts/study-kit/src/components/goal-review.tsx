import { useEffect, useState } from "react";
import {
  FileText,
  Paperclip,
  Plus,
  Check,
  X,
  ArrowUpRight,
} from "lucide-react";
import { authenticatedFetch } from "@/lib/auth";
import { blankTask, type ReviewItem } from "@/lib/goal-tracking";

const keyOf = (item: { kind: string; id: string }) => item.kind + ":" + item.id;
type Attachment = NonNullable<ReviewItem["attachment"]>;
const field =
  "min-w-0 w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm focus-visible:outline-blue-500";
const blue = "text-blue-600 dark:text-blue-400";
const describe = (x: Attachment) =>
  (x.kind === "document" ? "Document" : "File") +
  " · " +
  x.name +
  (x.detail ? " · " + x.detail : "");
export function ReviewPicker({
  userId,
  items,
  onChange,
}: {
  userId: string;
  items: ReviewItem[];
  onChange: (items: ReviewItem[]) => void;
}) {
  const [library, setLibrary] = useState<Attachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let ignore = false;
    async function load(kind: "file" | "document") {
      const name = kind === "file" ? "name" : "title";
      const url =
        (import.meta.env.VITE_SUPABASE_URL || "").replace(/\/$/, "") +
        "/rest/v1/" +
        kind +
        "s?select=id," +
        name +
        ",created_at&owner_id=eq." +
        encodeURIComponent(userId) +
        "&order=created_at.desc";
      const r = await authenticatedFetch(url, {
        headers: { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || "" },
      });
      if (!r.ok) throw Error();
      const rows: Record<string, string>[] = await r.json();
      return rows.map((row) => ({
        kind,
        id: row.id,
        name: row[name] || "Untitled",
        detail: new Date(row.created_at).toLocaleDateString(),
        reviewed: false,
      }));
    }
    setLoading(true);
    Promise.allSettled([load("document"), load("file")]).then((results) => {
      if (ignore) return;
      setFailed(results.some((r) => r.status === "rejected"));
      const data = results.flatMap((r) =>
        r.status === "fulfilled" ? r.value : [],
      );
      const names = new Set<string>(),
        dupes = new Set<string>();
      for (const x of data) {
        const key = x.kind + x.name;
        if (names.has(key)) dupes.add(key);
        names.add(key);
      }
      setLibrary(
        data.map((x) =>
          dupes.has(x.kind + x.name)
            ? { ...x, detail: x.detail + " · #" + x.id.slice(-6) }
            : x,
        ),
      );
      setLoading(false);
    });
    return () => {
      ignore = true;
    };
  }, [userId, reload]);
  function change(index: number, patch: Partial<ReviewItem>) {
    onChange(items.map((x, i) => (i === index ? { ...x, ...patch } : x)));
  }
  return (
    <fieldset className="min-w-0 space-y-3 sm:col-span-2 text-sm">
      <legend className="font-semibold">Tasks</legend>
      <p className="text-xs text-muted-foreground">
        Names are private labels. Copy the checklist to share it with a partner.
      </p>
      {items.map((item, i) => {
        const selected = item.attachment;
        const unavailable =
          selected && !library.some((x) => keyOf(x) === keyOf(selected));
        return (
          <div
            key={item.id}
            className="space-y-3 rounded-2xl border border-border bg-background/50 p-4"
          >
            <div className="flex items-center justify-between">
              <label htmlFor={"task-" + i} className="font-medium">
                Task {i + 1}
                {item.reviewed ? " · Completed" : ""}
              </label>
              {items.length > 1 && (
                <button
                  type="button"
                  className="rounded-full p-2 hover:bg-blue-500/10"
                  aria-label={"Remove task " + (i + 1)}
                  onClick={() => onChange(items.filter((_, j) => j !== i))}
                >
                  <X size={16} />
                </button>
              )}
            </div>
            <input
              id={"task-" + i}
              required
              maxLength={300}
              className={field}
              placeholder={i ? "Solve practice problems" : "Read chapter 3"}
              value={item.name}
              onChange={(e) => change(i, { name: e.target.value })}
            />
            <label className="block text-xs text-muted-foreground">
              Assigned to (optional)
              <input
                className={field + " mt-1.5 text-foreground"}
                value={item.assignee || ""}
                maxLength={60}
                placeholder="Me, partner name or both"
                onChange={(e) => change(i, { assignee: e.target.value })}
              />
            </label>
            <label className="grid min-w-0 gap-1.5">
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                <Paperclip size={14} />
                Attachment (optional)
              </span>
              <select
                aria-label={"Attachment for task " + (i + 1)}
                className={field + " truncate"}
                value={selected ? keyOf(selected) : ""}
                onChange={(e) =>
                  change(i, {
                    attachment: library.find(
                      (x) => keyOf(x) === e.target.value,
                    ),
                  })
                }
              >
                <option value="">No attachment</option>
                {unavailable && (
                  <option value={keyOf(selected)}>{describe(selected)}</option>
                )}
                {library.map((x) => (
                  <option key={keyOf(x)} value={keyOf(x)}>
                    {describe(x)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        );
      })}
      {loading ? (
        <p>Loading attachments…</p>
      ) : failed ? (
        <p>
          Some attachments couldn’t load.{" "}
          <button
            className={blue}
            type="button"
            onClick={() => setReload(reload + 1)}
          >
            Retry
          </button>
        </p>
      ) : !library.length ? (
        <p className="text-muted-foreground">
          You can add files and documents in Files, or leave attachments empty.
        </p>
      ) : null}
      <button
        className={
          "flex items-center gap-2 rounded-full bg-blue-500/10 px-4 py-2 font-medium " +
          blue
        }
        type="button"
        onClick={() => onChange([...items, blankTask()])}
      >
        <Plus size={16} />
        Add task
      </button>
    </fieldset>
  );
}
export function ReviewList({
  items,
  active,
  onChange,
}: {
  items: ReviewItem[];
  active: boolean;
  onChange: (items: ReviewItem[]) => void;
}) {
  return (
    <div className="divide-y divide-border rounded-2xl border border-border px-3">
      {items.map((x) => (
        <div key={x.id} className="flex items-center gap-2 py-3">
          <button
            type="button"
            role="checkbox"
            aria-checked={x.reviewed}
            aria-label={"Complete " + x.name}
            disabled={!active}
            className="grid size-11 -ml-2 shrink-0 place-items-center rounded-full hover:bg-blue-500/10"
            onClick={() =>
              onChange(
                items.map((i) =>
                  i === x ? { ...i, reviewed: !i.reviewed } : i,
                ),
              )
            }
          >
            <span
              className={
                "grid size-6 shrink-0 place-items-center rounded-full border-2 " +
                (x.reviewed
                  ? "border-blue-600 bg-blue-600 text-white"
                  : "border-blue-400")
              }
            >
              {x.reviewed && <Check size={15} />}
            </span>
          </button>
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span
              className={
                x.reviewed
                  ? "line-through text-muted-foreground"
                  : "font-medium"
              }
            >
              {x.name}
            </span>
            {x.assignee && (
              <p className="text-xs text-primary">Assigned to {x.assignee}</p>
            )}
            {x.attachment && (
              <div className="mt-1 flex gap-1 items-center text-xs text-muted-foreground">
                {x.attachment.kind === "document" ? (
                  <FileText size={14} />
                ) : (
                  <Paperclip size={14} />
                )}
                {x.attachment.name}
              </div>
            )}
          </div>
          {x.attachment && (
            <a
              aria-label={"Open " + x.attachment.name}
              className={
                "inline-flex items-center gap-1 rounded-full bg-blue-500/10 px-3 py-2 text-xs font-medium " +
                blue
              }
              target="_blank"
              rel="noopener"
              href={
                (x.attachment.kind === "file"
                  ? "/files?fileId="
                  : "/document/") + encodeURIComponent(x.attachment.id)
              }
            >
              Open
              <ArrowUpRight size={14} />
            </a>
          )}
        </div>
      ))}
    </div>
  );
}
export function GoalBar({ value, target }: { value: number; target: number }) {
  const width = Math.max(0, Math.min(100, (value / target) * 100));
  return (
    <div
      role="progressbar"
      aria-label="Goal progress"
      aria-valuemin={0}
      aria-valuemax={target}
      aria-valuenow={Math.min(value, target)}
      className="mt-2 h-2 w-full overflow-hidden rounded-full bg-blue-500/15"
    >
      <div
        className="h-full rounded-full bg-blue-500 transition-[width] motion-reduce:transition-none"
        style={{ width: width + "%" }}
      />
    </div>
  );
}
