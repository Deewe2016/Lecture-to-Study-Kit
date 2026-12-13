export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });
  const instruction = typeof req.body?.instruction === "string" ? req.body.instruction.trim() : "";
  const source = typeof req.body?.source === "string" ? req.body.source.trim().slice(0, 48000) : "";
  const sourceName = typeof req.body?.sourceName === "string" ? req.body.sourceName.trim().slice(0, 180) : "";
  const sourceFileId = typeof req.body?.sourceFileId === "string" ? req.body.sourceFileId.trim().slice(0, 80) : "";
  const requestedSourceUrl = typeof req.body?.sourceUrl === "string" ? req.body.sourceUrl.trim().slice(0, 500) : "";
  const sourceUrl = requestedSourceUrl.startsWith("/document/") || requestedSourceUrl.startsWith("/files?fileId=") ? requestedSourceUrl : sourceFileId ? "/files?fileId=" + encodeURIComponent(sourceFileId) : "/files";
  const imageDataUrl = typeof req.body?.imageDataUrl === "string" && /^data:image\/(png|jpeg);base64,/.test(req.body.imageDataUrl) ? req.body.imageDataUrl : "";
  const profile = req.body?.profile && typeof req.body.profile === "object" ? req.body.profile : {};
  if (!instruction && !source && !imageDataUrl) return res.status(400).json({ error: "Generation failed. Please try again." });
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "Generation failed. Please try again." });
  const system = [
    "Return only JSON with title and document. document must be a TipTap JSON doc node.",
    "Allowed nodes: doc, heading, paragraph, text, bulletList, orderedList, listItem, blockquote, hardBreak, table, tableRow, tableHeader, tableCell, taskList, taskItem.",
    "Allowed marks: bold, italic, underline, link. Never return HTML, scripts, style attributes, or raw markup.",
    "Use taskList and taskItem with attrs.checked=false for checklists.",
    "For notebooks, organize notes into sections and include a source reference in every section, naming the source file and page or section where available. Use a link mark with the exact source URL supplied in the user message for each source reference.",
    "Use only supported TipTap nodes. Avoid empty nodes. Match vocabulary and difficulty to the supplied age and grade, and use the language of the user request unless another language is requested.",
    "Ground claims in source material. For custom requests, create a useful structured study document."
  ].join("\n");
  const user = "Student age: " + String(profile.age ?? "not provided") + "\nGrade: " + String(profile.grade || "not provided") + "\nSource: " + (sourceName || "not supplied") + "\nSource URL for notebook references: " + sourceUrl + "\nRequest: " + (instruction || "Create a study document from the source.") + "\n\nSOURCE MATERIAL:\n" + source;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const userContent = imageDataUrl
        ? [{ type: "text", text: user + "\n\nRead the attached image as source material. Extract its relevant educational content before creating the requested document." }, { type: "image_url", image_url: { url: imageDataUrl } }]
        : user;
      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey }, body: JSON.stringify({ model: imageDataUrl ? "qwen/qwen3.8-27b" : (process.env.GROQ_MODEL || "openai/gpt-oss-20b"), temperature: 0.2, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: userContent }] }) });
      if (!response.ok) throw new Error("provider request failed");
      const payload = await response.json();
      const parsed = JSON.parse(payload?.choices?.[0]?.message?.content || "");
      const document = sanitizeDocument(parsed?.document);
      if (!document) throw new Error("invalid document structure");
      const title = typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim().slice(0, 120) : (instruction || sourceName || "Study Material").slice(0, 120);
      return res.status(200).json({ title, document });
    } catch (error) { console.error("[Study Material] Generation attempt " + (attempt + 1) + " failed:", error instanceof Error ? error.message : error); }
  }
  return res.status(502).json({ error: "Generation failed. Please try again." });
}
function sanitizeDocument(input) {
  const nodes = new Set(["doc","heading","paragraph","text","bulletList","orderedList","listItem","blockquote","hardBreak","table","tableRow","tableHeader","tableCell","taskList","taskItem"]);
  const marks = new Set(["bold","italic","underline","link"]); let count = 0;
  function safeHref(value) { if (typeof value !== "string") return null; try { const url = new URL(value, "https://flexus.local"); return ["https:","http:"].includes(url.protocol) || url.pathname.startsWith("/") ? value : null; } catch { return null; } }
  function clean(node, depth) {
    if (!node || typeof node !== "object" || depth > 18 || count++ > 1600 || !nodes.has(node.type)) return null;
    if (node.type === "text") { if (typeof node.text !== "string" || node.text.length > 12000) return null; const result = { type: "text", text: node.text }; if (Array.isArray(node.marks)) result.marks = node.marks.filter(mark => mark && marks.has(mark.type)).map(mark => mark.type === "link" ? { type: "link", attrs: { href: safeHref(mark.attrs?.href) } } : { type: mark.type }).filter(mark => mark.type !== "link" || mark.attrs.href); return result; }
    const result = { type: node.type };
    if (node.type === "heading") result.attrs = { level: [1,2,3].includes(Number(node.attrs?.level)) ? Number(node.attrs.level) : 2 };
    if (node.type === "taskItem") result.attrs = { checked: node.attrs?.checked === true };
    if (Array.isArray(node.content)) result.content = node.content.map(child => clean(child, depth + 1)).filter(Boolean);
    return result;
  }
  const allowedChildren = {
    doc: new Set(["heading","paragraph","bulletList","orderedList","blockquote","table","taskList"]),
    paragraph: new Set(["text","hardBreak"]),
    heading: new Set(["text","hardBreak"]),
    bulletList: new Set(["listItem"]),
    orderedList: new Set(["listItem"]),
    taskList: new Set(["taskItem"]),
    listItem: new Set(["paragraph","bulletList","orderedList","blockquote"]),
    taskItem: new Set(["paragraph","bulletList","orderedList","blockquote"]),
    blockquote: new Set(["paragraph","heading","bulletList","orderedList"]),
    table: new Set(["tableRow"]),
    tableRow: new Set(["tableHeader","tableCell"]),
    tableHeader: new Set(["paragraph","heading","bulletList","orderedList"]),
    tableCell: new Set(["paragraph","heading","bulletList","orderedList"]),
  };
  function valid(node) {
    if (!node || !nodes.has(node.type)) return false;
    const children = Array.isArray(node.content) ? node.content : [];
    if (node.type === "doc" && children.length === 0) return false;
    if (node.type === "tableRow" && children.length === 0) return false;
    if (node.type === "text" || node.type === "hardBreak") return !children.length;
    const allowed = allowedChildren[node.type];
    return Boolean(allowed) && children.every(child => allowed.has(child.type) && valid(child));
  }
  if (!input || input.type !== "doc" || !Array.isArray(input.content)) return null;
  const document = clean(input, 0);
  return document?.type === "doc" && valid(document) ? document : null;
}