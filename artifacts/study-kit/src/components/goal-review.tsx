import { useEffect, useState } from "react";
import {
  FileText,
  Paperclip,
  Plus,
  Check,
  X,
  ArrowUpRight,
  BookOpen,
} from "lucide-react";
import { authenticatedFetch } from "@/lib/auth";
import type { ReviewItem } from "@/lib/goal-tracking";

const label = { document: "Document", file: "File", topic: "Topic" };
const keyOf = (x: ReviewItem) => x.kind + ":" + x.id;
const field =
  "min-w-0 w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm focus-visible:outline-blue-500";
const blue = "text-blue-600 dark:text-blue-400";
const norm = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
function ItemName({ item }: { item: ReviewItem }) {
  const Icon = { file: Paperclip, document: FileText, topic: BookOpen }[
    item.kind
  ];
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3 text-left">
      <Icon size={17} className={"shrink-0 " + blue} />
      <span className="min-w-0">
        <span className="block font-medium [overflow-wrap:anywhere]">
          {item.name}
        </span>
        <span className="block text-xs text-muted-foreground">
          {label[item.kind]}
          {item.detail ? " · " + item.detail : ""}
        </span>
      </span>
    </span>
  );
}
export function ReviewPicker({
  userId,
  items,
  onChange,
}: {
  userId: string;
  items: ReviewItem[];
  onChange: (items: ReviewItem[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [library, setLibrary] = useState<ReviewItem[]>([]);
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
  const picked = new Set(items.map(keyOf));
  const matches = library.filter(
    (x) => !picked.has(keyOf(x)) && norm(x.name).includes(norm(query)),
  );
  const add = (item: ReviewItem) => {
    onChange([...items, item]);
    setQuery("");
  };
  const canAdd =
    !!query.trim() && !items.some((x) => norm(x.name) === norm(query));
  const addTopic = () => {
    if (canAdd)
      add({
        kind: "topic",
        name: query.trim(),
        id: crypto.randomUUID(),
        reviewed: false,
      });
  };
  return (
    <section className="sm:col-span-2 min-w-0 space-y-3 text-sm">
      <h3 className="font-semibold">What do you want to review?</h3>
      <p className="text-muted-foreground">
        Choose your notes or uploads below, or type a topic like “Cell
        division”.
      </p>
      {items.length > 0 && (
        <div className="space-y-1 rounded-2xl bg-blue-500/10 p-3">
          <p className={"text-xs font-semibold " + blue}>
            {items.length} selected
          </p>
          {items.map((x) => (
            <div key={keyOf(x)} className="flex items-center gap-2 py-1">
              <ItemName item={x} />
              {x.reviewed && <span className={blue}>Reviewed</span>}
              <button
                type="button"
                aria-label={"Remove " + x.name}
                className="rounded-full p-2 hover:bg-blue-500/10"
                onClick={() =>
                  onChange(items.filter((i) => keyOf(i) !== keyOf(x)))
                }
              >
                <X size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
      <input
        type="search"
        className={field}
        aria-label="Search materials or add a topic"
        placeholder="Search materials or type a topic"
        maxLength={160}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (!matches.length) addTopic();
          }
        }}
      />
      {query.trim() && (
        <button
          type="button"
          disabled={!canAdd}
          className={
            "flex items-center gap-1.5 text-left font-medium [overflow-wrap:anywhere] " +
            blue
          }
          onClick={addTopic}
        >
          <Plus className="shrink-0" size={16} />
          {canAdd
            ? "Add “" + query.trim() + "” as a topic"
            : "Already on your list"}
        </button>
      )}
      {loading ? (
        <p>Loading materials…</p>
      ) : (
        <>
          {failed && (
            <p role="alert">
              Some materials couldn’t load.{" "}
              <button
                type="button"
                className={blue}
                onClick={() => setReload(reload + 1)}
              >
                Retry
              </button>
            </p>
          )}
          {matches.length ? (
            <div className="max-h-56 divide-y divide-border overflow-y-auto rounded-2xl border border-border">
              {matches.map((x) => (
                <button
                  key={keyOf(x)}
                  type="button"
                  className="flex w-full items-center gap-3 px-3 py-2.5 hover:bg-blue-500/10"
                  onClick={() => add(x)}
                >
                  <ItemName item={x} />
                  <Plus className={blue} size={18} />
                </button>
              ))}
            </div>
          ) : !failed && !query.trim() && !items.length ? (
            <p>
              No saved materials yet. Add a topic above or{" "}
              <a href="/files" target="_blank" rel="noopener" className={blue}>
                open Files
              </a>{" "}
              to create a document or upload a file.
            </p>
          ) : null}
        </>
      )}
    </section>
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
        <div key={keyOf(x)} className="flex items-center gap-2 py-3">
          <button
            type="button"
            role="checkbox"
            aria-checked={x.reviewed}
            aria-label={"Reviewed " + x.name}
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
          <ItemName item={x} />
          {x.kind !== "topic" && (
            <a
              aria-label={"Open " + x.name}
              className={
                "inline-flex items-center gap-1 rounded-full bg-blue-500/10 px-3 py-2 text-xs font-medium " +
                blue
              }
              target="_blank"
              rel="noopener"
              href={
                (x.kind === "file" ? "/files?fileId=" : "/document/") +
                encodeURIComponent(x.id)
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
