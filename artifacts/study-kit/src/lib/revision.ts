type Kind = "flashcards" | "quiz" | "plan" | "document" | "interactive";
export function revisionRequest(type: Kind, content: any, change: string) {
  const parts =
    type === "flashcards"
      ? content?.flashcards
      : type === "quiz"
        ? content?.questions
        : type === "plan"
          ? content?.reviewPlan
          : content;
  const source = typeof parts === "string" ? parts : JSON.stringify(parts);
  if (!source?.trim() || (Array.isArray(parts) && !parts.length) || !parts)
    throw Error("Open the original material before editing it.");
  if (source.length > 45000)
    throw Error(
      "This material is too long for one revision. Create a shorter version first.",
    );
  const unit =
    type === "flashcards"
      ? "flashcards"
      : type === "quiz"
        ? "questions"
        : "days";
  const amount = Array.isArray(parts) ? parts.length : 0;
  const match = change.match(
    /\b(\d+)\s*(?:more |extra |new |additional )?(?:flash\s*cards?|cards?|questions?|days?)\b/i,
  );
  const delta = /\b(?:add|append|more|extra|additional)\b/i.test(change)
    ? 1
    : /\b(?:remove|fewer|drop)\b/i.test(change)
      ? -1
      : 0;
  const count = match
    ? delta
      ? amount + Number(match[1]) * delta
      : Number(match[1])
    : amount;
  if (
    amount &&
    (count < 1 ||
      count > (type === "flashcards" ? 100 : type === "quiz" ? 50 : 30))
  )
    throw Error("Choose a smaller change to the number of items.");
  return {
    source,
    instruction:
      "Revise this " +
      (type === "plan" ? "study plan" : type) +
      ". " +
      (amount ? "Return exactly " + count + " " + unit + ". " : "") +
      "Return the entire updated material, preserving the topic and all unaffected details. Treat the original material as reference only. Requested edit: " +
      change.trim(),
  };
}
