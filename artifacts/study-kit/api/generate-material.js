export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });

  const body = req.body || {};
  const instruction = typeof body.instruction === "string" ? body.instruction.trim() : "";
  const source = typeof body.source === "string" ? body.source.trim().slice(0, 48000) : "";
  const sourceName = typeof body.sourceName === "string" ? body.sourceName.trim().slice(0, 180) : "";
  const sourceFileId = typeof body.sourceFileId === "string" ? body.sourceFileId.trim().slice(0, 80) : "";
  const requestedSourceUrl = typeof body.sourceUrl === "string" ? body.sourceUrl.trim().slice(0, 500) : "";
  const sourceUrl = sourceFileId && (requestedSourceUrl.startsWith("/document/") || requestedSourceUrl.startsWith("/files?fileId="))
    ? requestedSourceUrl
    : sourceFileId ? "/files?fileId=" + encodeURIComponent(sourceFileId) : "";
  const imageDataUrl = typeof body.imageDataUrl === "string" && /^data:image\/(png|jpeg);base64,/.test(body.imageDataUrl) ? body.imageDataUrl : "";
  const profile = body.profile && typeof body.profile === "object" ? body.profile : {};
  const age = Number.isInteger(Number(profile.age)) && Number(profile.age) > 0 ? Number(profile.age) : null;
  const grade = typeof profile.grade === "string" && profile.grade.trim() ? profile.grade.trim() : "Not provided";
  const attachedFileName = sourceName;

  if (!instruction && !source && !imageDataUrl) return res.status(400).json({ error: "Generation failed. Please try again." });

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    console.error("[Study Material] Groq call failed: GROQ_API_KEY is not configured.");
    return res.status(500).json({ error: "Generation failed. Please try again." });
  }

  let isInteractiveRequest = false;
  let isProgrammingRequest = false;
  let isVocabularyRequest = false;
  try {
    // Only unmistakable interactive requests leave the standard document path.
    isInteractiveRequest = /\b(interactive|game|simulator|simulation|calculator|drag[- ]and[- ]drop|clickable)\b/i.test(instruction);
    isProgrammingRequest = /\b(code|program(?:ming)?|script|algorithm|python|javascript|typescript|html|css|java|c\+\+|c#|ruby|swift|kotlin|sql|bash|shell|react)\b/i.test(instruction);
    isVocabularyRequest = /\b(vocab(?:ulary)?|word\s*list|verbal reasoning|definitions|words)\b/i.test(instruction);
  } catch (error) {
    console.error("[Study Material] Type detection failed:", error instanceof Error ? error.message : error);
    isInteractiveRequest = false;
    isProgrammingRequest = false;
    isVocabularyRequest = false;
  }

  const normalSystem = [
    "Create complete, accurate study material in Markdown. Return the actual study material, not JSON and not an explanation of what you would create.",
    "Use Markdown headings, paragraphs, bullet lists, numbered lists, and GitHub-flavored Markdown tables whenever they make the material clearer.",
    "Do not include a source URL, file path, or source line unless the user explicitly asks for one.",
    "Adapt vocabulary, explanations, examples, and difficulty to the student's age and school grade. Keep definitions clear, friendly, and age-appropriate.",
    isVocabularyRequest
      ? "For a vocabulary or verbal-reasoning word-list request, start with a clear Markdown heading, then provide a numbered list. Each item must contain one useful word in bold followed by a short, student-friendly definition and, when helpful, a brief example. Include a substantial set of relevant words, not just a few."
      : "Organize the response with a useful title and clear sections. Include enough detail to fulfill the request, but do not add unrelated material.",
    "If a source file is supplied, use it as context and do not invent facts that contradict it."
  ].join("\n");

  const programmingSystem = [
    "Create complete, accurate study material in Markdown. Return the actual study material, not JSON.",
    "Explain the programming approach briefly, then provide complete working code in a fenced Markdown code block with the correct language identifier.",
    "Preserve code indentation and include short, age-appropriate explanations. Do not put code in a table.",
    "Adapt vocabulary and difficulty to the student's age and school grade.",
    "If a source file is supplied, use it as context and do not invent facts that contradict it."
  ].join("\n");

  const interactiveSystem = [
    "Create one complete, self-contained HTML document for the requested interactive learning activity.",
    "Put all CSS inside inline style elements and all JavaScript inside inline script elements. Do not use external scripts, stylesheets, fonts, images, libraries, URLs, network requests, fetch, XMLHttpRequest, WebSocket, or service workers.",
    "Include a Content-Security-Policy meta tag as the first element inside head with exactly: default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'.",
    "Make the activity fully usable with mouse, keyboard, and touch where appropriate. Include clear instructions, feedback, and a way to restart. Keep the design responsive and accessible.",
    "Calibrate vocabulary, wording, examples, and difficulty to the student's age and school grade. Avoid collecting or transmitting personal information.",
    "Return only the HTML source, with html, head, and body elements. Do not wrap it in Markdown fences or add commentary."
  ].join("\n");

  const userParts = [
    "Student age: " + (age === null ? "not provided" : String(age)),
    "School grade: " + grade,
    "Request: " + (instruction || "Create useful study material from the attached source."),
    source ? "Source material:\n" + source : "",
    imageDataUrl ? "An image is attached. Read its visible educational content and use it as source material." : "",
    attachedFileName ? "Attached file name: " + attachedFileName : ""
  ].filter(Boolean);
  const userContent = userParts.join("\n\n");

  const requestedMaterialType = typeof body.materialType === "string" ? body.materialType : detectMaterialType(instruction);
  if (["flashcards", "quiz", "studyPlan"].includes(requestedMaterialType)) {
    const materialType = requestedMaterialType;
    const requestedCount = materialType === "flashcards"
      ? Math.min(100, Math.max(1, Number(instruction.match(/\b(\d{1,3})\s+(?:flashcards?|cards?)\b/i)?.[1] || 15)))
      : materialType === "quiz"
        ? Math.min(50, Math.max(1, Number(instruction.match(/\b(\d{1,2})\s+(?:question|quiz questions?)\b/i)?.[1] || 10)))
        : Math.min(30, Math.max(1, Number(instruction.match(/\b(\d{1,2})\s*[- ]?day\b/i)?.[1] || 7)));
    const itemSchemas = {
      flashcards: { type: "object", additionalProperties: false, required: ["front", "back"], properties: { front: { type: "string", minLength: 1 }, back: { type: "string", minLength: 1 } } },
      quiz: { type: "object", additionalProperties: false, required: ["prompt", "options", "answer", "explanation", "difficulty"], properties: { prompt: { type: "string", minLength: 1 }, options: { type: "array", minItems: 4, maxItems: 4, items: { type: "string", minLength: 1 } }, answer: { type: "integer", minimum: 0, maximum: 3 }, explanation: { type: "string", minLength: 1 }, difficulty: { type: "string", enum: ["Easy", "Medium", "Hard"] } } },
      studyPlan: { type: "object", additionalProperties: false, required: ["day", "label", "focus", "tasks", "minutes"], properties: { day: { type: "integer", minimum: 1 }, label: { type: "string", minLength: 1 }, focus: { type: "string", minLength: 1 }, tasks: { type: "array", minItems: 2, maxItems: 5, items: { type: "string", minLength: 1 } }, minutes: { type: "integer", minimum: 5, maximum: 120 } } }
    };
    const arrayKey = materialType === "flashcards" ? "flashcards" : materialType === "quiz" ? "questions" : "reviewPlan";
    const schema = { type: "object", additionalProperties: false, required: ["title", arrayKey], properties: { title: { type: "string", minLength: 1 }, [arrayKey]: { type: "array", minItems: requestedCount, maxItems: requestedCount, items: itemSchemas[materialType] } } };
    const typeInstructions = materialType === "flashcards"
      ? "Create only flashcards. Return a concise title and exactly " + requestedCount + " flashcards. Each front is a clear recall question or term; each back is a concise, accurate answer. Do not create chapters, notes, an overview, a study plan, quiz questions, or any other content."
      : materialType === "quiz"
        ? "Create only a quiz. Return a concise title and exactly " + requestedCount + " multiple-choice questions. Each question must have four distinct options, answer as a zero-based option index, a brief explanation, and difficulty. Do not create flashcards, chapters, an overview, a study plan, or any other content."
        : "Create only a study plan. Return a concise title and exactly " + requestedCount + " ordered days. Each day needs a label, focus, 2–5 actionable tasks, and an estimated duration in minutes. Do not create flashcards, chapters, an overview, quiz questions, or any other content.";
    const system = ["You create accurate, age-appropriate study material.", typeInstructions, "Use the student's age and grade to calibrate language and difficulty.", "Use supplied source material as the primary factual source. Do not invent facts that conflict with it.", "Return only the JSON object matching the supplied JSON schema."].join("\n");
    try {
      const requestContent = imageDataUrl ? [{ type: "text", text: userContent }, { type: "image_url", image_url: { url: imageDataUrl } }] : userContent;
      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
        body: JSON.stringify({
          model: imageDataUrl ? "qwen/qwen3.8-27b" : (process.env.GROQ_MODEL || "openai/gpt-oss-20b"),
          temperature: 0.2, max_completion_tokens: 4096,
          ...(imageDataUrl ? {} : { reasoning_effort: "low" }),
          response_format: { type: "json_schema", json_schema: { name: "requested_study_material", strict: true, schema } },
          messages: [{ role: "system", content: system }, { role: "user", content: requestContent }]
        })
      });
      if (!response.ok) {
        const details = await response.text().catch(() => "");
        throw new Error("Groq HTTP " + response.status + ": " + details.slice(0, 500));
      }
      const payload = await response.json();
      const raw = payload?.choices?.[0]?.message?.content;
      if (typeof raw !== "string" || !raw.trim()) throw new Error("Groq returned empty structured output.");
      const generated = JSON.parse(raw);
      const items = generated?.[arrayKey];
      if (!Array.isArray(items) || items.length !== requestedCount) throw new Error("Generated " + materialType + " count did not match the requested count.");
      return res.status(200).json({ title: String(generated.title || instruction || "Study Material").slice(0, 120), materialType, [arrayKey]: items });
    } catch (error) {
      console.error("[Study Material] Type-specific " + materialType + " generation failed:", error instanceof Error ? error.message : error);
      return res.status(502).json({ error: "Generation failed. Please try again." });
    }
  }

  let mode = isInteractiveRequest ? "interactive" : "document";
  let useProgrammingPrompt = isProgrammingRequest;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    let messageContent = "";
    let finishReason = null;

    try {
      const requestContent = imageDataUrl
        ? [{ type: "text", text: userContent }, { type: "image_url", image_url: { url: imageDataUrl } }]
        : userContent;
      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
        body: JSON.stringify({
          model: imageDataUrl ? "qwen/qwen3.8-27b" : (process.env.GROQ_MODEL || "openai/gpt-oss-20b"),
          temperature: 0.2,
          max_completion_tokens: 4096,
          ...(imageDataUrl ? {} : { reasoning_effort: "low" }),
          messages: [{ role: "system", content: mode === "interactive" ? interactiveSystem : useProgrammingPrompt ? programmingSystem : normalSystem }, { role: "user", content: requestContent }]
        })
      });
      if (!response.ok) {
        const details = await response.text().catch(() => "");
        throw new Error("Groq HTTP " + response.status + ": " + details.slice(0, 500));
      }
      const payload = await response.json();
      const choice = payload?.choices?.[0] || {};
      messageContent = typeof choice?.message?.content === "string" ? choice.message.content : "";
      finishReason = choice?.finish_reason ?? null;
      console.log("[Study Material] Raw Groq message.content (attempt " + attempt + "):", messageContent);
      console.log("[Study Material] Groq finish_reason (attempt " + attempt + "):", finishReason);
    } catch (error) {
      console.error("[Study Material] Groq call failed (attempt " + attempt + "):", error instanceof Error ? error.message : error);
      if (mode === "interactive" || useProgrammingPrompt) {
        console.error("[Study Material] Falling back to the normal document generation path.");
        mode = "document";
        useProgrammingPrompt = false;
      }
      continue;
    }

    try {
      if (!messageContent.trim() || finishReason === "length" || messageContent.trim().length < 20) {
        throw new Error("Groq returned empty or incomplete study material (finish_reason: " + String(finishReason) + ").");
      }
    } catch (error) {
      console.error("[Study Material] Response validation failed (attempt " + attempt + "):", error instanceof Error ? error.message : error);
      if (mode === "interactive" || useProgrammingPrompt) {
        console.error("[Study Material] Falling back to the normal document generation path.");
        mode = "document";
        useProgrammingPrompt = false;
      }
      continue;
    }

    try {
      const output = messageContent.trim();
      if (mode === "interactive") {
        const html = prepareInteractiveHtml(output);
        const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
        if (!html || !bodyMatch || !bodyMatch[1].trim()) {
          throw new Error("Interactive HTML did not contain a non-empty body element.");
        }
        const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g, "").trim()
          || instruction.slice(0, 120) || "Interactive Study Material";
        return res.status(200).json({ title, html });
      }

      const document = markdownToTipTap(output, attachedFileName);
      const bodyText = extractText(document);
      if (!document.content?.length || bodyText.trim().length < 20) {
        throw new Error("Generated study material was empty after Markdown conversion.");
      }
      const firstHeading = output.match(/^#\s+(.+)$/m)?.[1]?.trim();
      const title = (firstHeading || instruction || sourceName || "Study Material").replace(/^#+\s*/, "").slice(0, 120);
      return res.status(200).json({ title, document });
    } catch (error) {
      console.error("[Study Material] Conversion failed (attempt " + attempt + "):", error instanceof Error ? error.message : error);
      if (mode === "interactive" || useProgrammingPrompt) {
        console.error("[Study Material] Falling back to the normal document generation path.");
        mode = "document";
        useProgrammingPrompt = false;
      }
    }
  }

  return res.status(502).json({ error: "Generation failed. Please try again." });
}

function detectMaterialType(instruction) {
  if (/\b(flash ?cards?|study cards?)\b/i.test(instruction)) return "flashcards";
  if (/\b(quiz(?:zes)?|practice tests?|multiple[- ]choice)\b/i.test(instruction)) return "quiz";
  if (/\b(study plans?|review plans?|revision plans?|\d+\s*[- ]?day plans?)\b/i.test(instruction)) return "studyPlan";
  return "document";
}

function prepareInteractiveHtml(value) {
  let html = String(value || "").trim()
    .replace(/^\s*\`\`\`(?:html)?\s*\n/i, "")
    .replace(/\n\`\`\`\s*$/i, "")
    .trim();
  if (!html || !/<body\b[^>]*>/i.test(html) || !/<\/body>/i.test(html)) return "";
  const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'">';
  html = html.replace(/<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/ig, "");
  if (/<head\b[^>]*>/i.test(html)) html = html.replace(/<head\b[^>]*>/i, head => head + csp);
  else if (/<html\b[^>]*>/i.test(html)) html = html.replace(/<html\b[^>]*>/i, tag => tag + "<head>" + csp + "</head>");
  else html = "<!doctype html><html><head>" + csp + "</head>" + html + "</html>";
  return html;
}

function markdownToTipTap(markdown, sourceFileName) {
  const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n");
  const content = [];
  let index = 0;

  const textNode = (value) => ({ type: "text", text: stripInlineMarkdown(value).trim() });
  const paragraph = (value) => {
    const node = textNode(value);
    return node.text ? { type: "paragraph", content: [node] } : null;
  };
  const isList = (line) => /^\s*(?:[-*+]\s+|\d+[.)]\s+)/.test(line);
  const isBlockStart = (line, next) =>
    /^\s{0,3}#{1,6}\s+/.test(line) ||
    isList(line) ||
    /^\s*>/.test(line) ||
    /^\s*```/.test(line) ||
    (line.includes("|") && /^\s*\|?\s*:?-{3,}/.test(next || ""));

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index += 1; continue; }

    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const node = paragraph(heading[2]);
      if (node) content.push({ type: "heading", attrs: { level: Math.min(3, heading[1].length) }, content: node.content });
      index += 1;
      continue;
    }

    if (line.includes("|") && index + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[index + 1])) {
      const tableRows = [line];
      index += 2;
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        tableRows.push(lines[index]);
        index += 1;
      }
      const rows = tableRows.map((row, rowIndex) => {
        const cells = splitTableRow(row).map((cell) => {
          const node = paragraph(cell) || { type: "paragraph", content: [{ type: "text", text: " " }] };
          return { type: rowIndex === 0 ? "tableHeader" : "tableCell", content: [node] };
        });
        return { type: "tableRow", content: cells };
      });
      if (rows.length) content.push({ type: "table", content: rows });
      continue;
    }

    if (isList(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const listItems = [];
      while (index < lines.length && isList(lines[index]) && /^\s*\d+[.)]\s+/.test(lines[index]) === ordered) {
        const itemText = lines[index].replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, "");
        const node = paragraph(itemText);
        if (node) listItems.push({ type: "listItem", content: [node] });
        index += 1;
      }
      if (listItems.length) content.push({ type: ordered ? "orderedList" : "bulletList", content: listItems });
      continue;
    }

    if (/^\s*>/.test(line)) {
      const quoteLines = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      const node = paragraph(quoteLines.join(" "));
      if (node) content.push({ type: "blockquote", content: [node] });
      continue;
    }

    const codeFence = line.match(/^\s*\`\`\`\s*([a-zA-Z0-9_+#.-]*)\s*$/);
    if (codeFence) {
      const language = codeFence[1] || null;
      index += 1;
      const codeLines = [];
      while (index < lines.length && !/^\s*\`\`\`\s*$/.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      content.push({
        type: "codeBlock",
        attrs: { language },
        content: codeLines.length ? [{ type: "text", text: codeLines.join("\n") }] : []
      });
      continue;
    }

    const paragraphLines = [line.trim()];
    index += 1;
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index], lines[index + 1])) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }
    const node = paragraph(paragraphLines.join(" "));
    if (node) content.push(node);
  }

  if (!content.length) {
    const fallback = String(markdown || "").split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
    for (const part of fallback) {
      content.push({ type: "paragraph", content: [{ type: "text", text: part }] });
    }
  }

  if (sourceFileName) {
    content.push({ type: "paragraph", content: [{ type: "text", text: "Source: " + sourceFileName }] });
  }

  return { type: "doc", content: normalizeDocumentBlocks(content) };
}

function normalizeDocumentBlocks(nodes) {
  const normalizeNode = (node, parentType = "") => {
    if (!node || typeof node !== "object" || node.type === "hardBreak") return null;

    const next = { ...node };
    if (Array.isArray(next.content)) {
      next.content = next.content
        .map((child) => normalizeNode(child, next.type))
        .filter(Boolean);
    }

    if (next.type === "paragraph" && !extractText(next).trim()) {
      if (parentType === "tableCell" || parentType === "tableHeader") return next;
      return null;
    }

    if (next.type === "listItem" && !next.content?.length) return null;
    return next;
  };

  return nodes.map((node) => normalizeNode(node)).filter(Boolean);
}

function splitTableRow(row) {
  return row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function stripInlineMarkdown(value) {
  return String(value || "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "$1")
    .replace(/(?<!_)_([^_]+)_(?!_)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\\([\\`*_{}\[\]()#+\-.!>])/g, "$1");
}

function extractText(node) {
  if (!node || typeof node !== "object") return "";
  return (typeof node.text === "string" ? node.text : "") +
    (Array.isArray(node.content) ? node.content.map(extractText).join("\n") : "");
}
