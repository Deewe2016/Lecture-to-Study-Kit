import { readDraft } from "@/lib/study-draft";
import { useState } from "react";
import { aiFetch } from "@/lib/ai-fetch";
import { getStoredUser } from "@/lib/auth";
import { directMatches, planIndexes, type Entry } from "@/lib/workspace";
import { Sparkles } from "lucide-react";

type Folder = {
  id: string;
  name: string;
  parent_folder_id: string | null;
  owner_id: string;
};
type Props = {
  owner: string;
  root?: Folder;
  folders: Folder[];
  entries: Entry[];
  api: <T>(url: string, init: RequestInit) => Promise<T>;
  reload: () => Promise<void>;
  open: (id: string) => void;
};
const btn =
  "rounded-full bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50";
const field =
  "min-w-0 rounded-xl border border-border bg-background px-3 py-2 text-sm";
export function FileOrganizer({
  owner,
  root,
  folders,
  entries,
  api,
  reload,
  open,
}: Props) {
  const [request, setRequest] = useState(() => readDraft("files")?.title || "");
  const [samples, setSamples] = useState(false);
  const [plan, setPlan] = useState<Entry[]>([]);
  const [chosen, setChosen] = useState<number[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [undo, setUndo] = useState<{ items: Entry[]; to: string }>();
  const [destination, setDestination] = useState("");
  const existing = folders.find(
    (f) =>
      f.owner_id === owner &&
      f.parent_folder_id === root?.id &&
      f.name.trim().toLowerCase() === name.trim().toLowerCase(),
  );
  const selected = chosen
    .map((i) => plan[i])
    .filter((e) => e && (!existing || e.folder_id !== existing.id));
  async function preview() {
    if (busy || !request.trim()) return;
    setBusy(true);
    setMessage("");
    setPlan([]);
    setDestination("");
    try {
      const matches: number[] = [];
      let folder = "",
        offline = false;
      for (let i = 0; i < entries.length; i += 50) {
        const batch = entries.slice(i, i + 50);
        try {
          const res = await aiFetch("/api/ai-assistant", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "organize",
              request,
              items: batch.map((e) => ({
                name: e.name,
                kind: e.table,
                tag: e.tag,
                excerpt: samples ? e.excerpt : undefined,
              })),
            }),
          });
          const body = await res.json();
          if (!res.ok || !Array.isArray(body.indexes)) throw Error();
          const indexes = planIndexes(body.indexes, batch.length);
          if (indexes.length && !folder && typeof body.folder === "string")
            folder = body.folder;
          matches.push(...indexes.map((n) => n + i));
        } catch {
          offline = true;
          break;
        }
      }
      const picked = offline
        ? directMatches(
            request,
            entries.map((e) => ({
              name: e.name,
              id: e.id,
              table: e.table,
              tag: e.tag,
              folder_id: e.folder_id,
              excerpt: samples ? e.excerpt : undefined,
            })),
          )
        : matches;
      setPlan(entries);
      setChosen(picked);
      setName(
        folder.replace(/[\\/]/g, " ").trim().slice(0, 80) ||
          (/vocab/i.test(request) ? "Vocabulary" : ""),
      );
      setMessage(
        (offline ? "AI unavailable. Using keyword matches. " : "") +
          (picked.length
            ? "Review the suggestions before moving anything."
            : "No matches. Select items yourself or try another description."),
      );
    } finally {
      setBusy(false);
    }
  }
  async function apply(reverse = false) {
    if (busy || !root || getStoredUser()?.id !== owner) return;
    const items = reverse ? undo?.items : selected;
    if (!items?.length || (!reverse && !name.trim())) return;
    setBusy(true);
    setMessage("");
    let to = reverse ? undo!.to : existing?.id;
    const done: Entry[] = [],
      failed: Entry[] = [];
    try {
      if (!to) {
        const rows = await api<Folder[]>("/rest/v1/folders?select=*", {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            name: name.trim(),
            owner_id: owner,
            parent_folder_id: root.id,
          }),
        });
        to = rows[0]?.id;
        if (!to) throw Error();
      }
      for (const e of items) {
        const from = reverse ? to : e.folder_id;
        const target = reverse ? e.folder_id : to;
        if (
          getStoredUser()?.id !== owner ||
          !entries.some(
            (x) => x.table === e.table && x.id === e.id && x.folder_id === from,
          )
        ) {
          failed.push(e);
          continue;
        }
        try {
          const filter = new URLSearchParams({
            id: "eq." + e.id,
            owner_id: "eq." + owner,
            folder_id: from ? "eq." + from : "is.null",
            select: "id",
          });
          const rows = await api<{ id: string }[]>(
            "/rest/v1/" + e.table + "?" + filter,
            {
              method: "PATCH",
              headers: { Prefer: "return=representation" },
              body: JSON.stringify({ folder_id: target }),
            },
          );
          if (rows?.[0]?.id !== e.id) throw Error();
          done.push(e);
        } catch {
          failed.push(e);
        }
      }
      if (reverse) setUndo(failed.length ? { items: failed, to } : undefined);
      else if (done.length) setUndo({ items: done, to });
      setDestination(reverse ? "" : to);
      setMessage(
        (reverse ? "Restored " : "Moved ") +
          done.length +
          " of " +
          items.length +
          (reverse
            ? " items."
            : " to " + (existing?.name || name.trim()) + ".") +
          (failed.length
            ? " Some items changed or couldn’t be moved. Check your files."
            : ""),
      );
      setPlan(reverse ? [] : failed);
      setChosen([]);
    } catch {
      setMessage("Could not create the folder. No items were moved.");
    } finally {
      await reload();
      setBusy(false);
    }
  }
  return (
    <section className="mb-5 rounded-2xl border border-primary/20 bg-primary/5 p-4 text-sm">
      <h2 className="flex items-center gap-2 font-semibold text-primary">
        <Sparkles size={16} />
        Organize with Flexus
      </h2>
      <form
        className="mt-3 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void preview();
        }}
      >
        <input
          className={field + " flex-1 basis-60"}
          aria-label="Organize my files"
          maxLength={500}
          disabled={busy}
          value={request}
          onChange={(e) => {
            setRequest(e.target.value);
            setPlan([]);
            setMessage("");
          }}
          placeholder="Put all my vocabulary files into one folder"
        />
        <button
          className={btn}
          disabled={busy || !request.trim() || !entries.length}
        >
          {busy ? "Working…" : "Preview"}
        </button>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">
        Checks names and topic tags across your own files, documents and
        whiteboards. Uploaded file contents stay private.
      </p>
      <label className="mt-2 flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          className="accent-primary"
          checked={samples}
          disabled={busy}
          onChange={(e) => {
            setSamples(e.target.checked);
            setPlan([]);
            setMessage("");
          }}
        />
        Include the first 160 characters of each of my documents in the AI
        request
      </label>
      {message && (
        <p role="status" className="mt-3">
          {message}
        </p>
      )}
      {!!plan.length && (
        <fieldset disabled={busy} className="mt-3 min-w-0 space-y-3">
          <label className="block">
            Folder in My Files
            <input
              className={field + " mt-1 block w-full"}
              maxLength={80}
              placeholder="Folder name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <p className="text-xs">
            {!root
              ? "Waiting for My Files…"
              : existing
                ? "Use existing folder. Items already there will stay put."
                : "A new folder will be created when you confirm."}
          </p>
          <div className="max-h-56 overflow-auto rounded-xl bg-background p-2">
            {plan.map((e, i) => (
              <label
                key={e.table + e.id}
                className="flex items-center gap-2 p-2"
              >
                <input
                  className="accent-primary"
                  type="checkbox"
                  checked={chosen.includes(i)}
                  onChange={(event) =>
                    setChosen(
                      event.target.checked
                        ? [...chosen, i]
                        : chosen.filter((n) => n !== i),
                    )
                  }
                />
                <span className="min-w-0 break-words">
                  {e.name}
                  <small className="block text-muted-foreground">
                    {e.table.slice(0, -1)} ·{" "}
                    {folders.find((f) => f.id === e.folder_id)?.name ||
                      "My Files"}
                  </small>
                </span>
              </label>
            ))}
          </div>
          <button
            className={btn}
            disabled={
              !selected.length || !root || !name.trim() || /[\\/]/.test(name)
            }
            onClick={() => apply()}
          >
            Move {selected.length} {selected.length === 1 ? "item" : "items"}
          </button>
          <button
            className="ml-3"
            onClick={() => {
              setPlan([]);
              setMessage("");
            }}
          >
            Cancel
          </button>
        </fieldset>
      )}
      <div className="flex flex-wrap gap-4 text-primary">
        {destination && (
          <button
            className="mt-3"
            disabled={busy}
            onClick={() => open(destination)}
          >
            Open folder
          </button>
        )}
        {undo && (
          <button className="mt-3" disabled={busy} onClick={() => apply(true)}>
            Undo last move
          </button>
        )}
      </div>
    </section>
  );
}
