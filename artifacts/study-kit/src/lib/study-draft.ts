import { getStoredUser } from "./auth";
type Draft = { title: string; notes: string };
export function openDraft(
  page: "practice" | "calendar" | "assistant" | "files",
  draft: Draft,
) {
  const id = crypto.randomUUID();
  sessionStorage.setItem(
    "flexus-draft-" + getStoredUser()?.id,
    JSON.stringify({ ...draft, id, page }),
  );
  window.location.assign("/" + page + "?draft=" + id);
}
export function readDraft(page: string): Draft | undefined {
  try {
    const id = new URLSearchParams(window.location.search).get("draft");
    if (!id) return;
    const d = JSON.parse(
      sessionStorage.getItem("flexus-draft-" + getStoredUser()?.id) || "null",
    );
    if (d?.id === id && d.page === page) return d;
  } catch {}
  return undefined;
}
