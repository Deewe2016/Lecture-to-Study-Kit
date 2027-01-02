import { groqFetch, sendBusy } from "../server/groq.js";
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });

  const body = req.body || {};
  const instruction = typeof body.instruction === "string" ? body.instruction.trim() : "";
  const source = typeof body.source === "string" ? body.source.trim().replace(/\n{4,}/g, "\n\n").slice(0, 48000) : "";
  const sourceName = typeof body.sourceName === "string" ? body.sourceName.trim().slice(0, 180) : "";
  const sourceFileId = typeof body.sourceFileId === "string" ? body.sourceFileId.trim().slice(0, 80) : "";
  const requestedSourceUrl = typeof body.sourceUrl === "string" ? body.sourceUrl.trim().slice(0, 500) : "";
  const sourceUrl = sourceFileId && (requestedSourceUrl.startsWith("/document/") || requestedSourceUrl.startsWith("/files?fileId="))
    ? requestedSourceUrl
    : sourceFileId ? "/files?fileId=" + encodeURIComponent(sourceFileId) : "";
  const imageDataUrl = typeof body.imageDataUrl === "string" && /^data:image\/(png|jpeg);base64,/.test(body.imageDataUrl) ? body.imageDataUrl : "";
  const profile = body.profile && typeof body.profile === "object" ? body.profile : {};
  const age = Number.isInteger(Number(profile.age)) && Number(profile.age) > 0 ? Number(profile.age) : 13;
  const grade = typeof profile.grade === "string" && profile.grade.trim() ? profile.grade.trim() : "Middle school";
  const attachedFileName = sourceName;
  const gradeReport = body.gradeReport && typeof body.gradeReport === "object" ? {
    rubric: body.gradeReport.rubric || null,
    score: body.gradeReport.score ?? null,
    grade: body.gradeReport.grade ?? null,
    summary: typeof body.gradeReport.summary === "string" ? body.gradeReport.summary.slice(0, 2000) : "",
    categories: Array.isArray(body.gradeReport.categories) ? body.gradeReport.categories.slice(0, 30) : [],
    strengths: Array.isArray(body.gradeReport.strengths) ? body.gradeReport.strengths.slice(0, 20) : [],
    nextSteps: Array.isArray(body.gradeReport.nextSteps) ? body.gradeReport.nextSteps.slice(0, 20) : [],
    targetedHints: Array.isArray(body.gradeReport.targetedHints) ? body.gradeReport.targetedHints.slice(0, 30) : [],
    weakCategories: Array.isArray(body.gradeReport.weakCategories) ? body.gradeReport.weakCategories.slice(0, 30) : []
  } : null;
  const gradeReportContext = gradeReport
    ? "GRADE REPORT CONTEXT:\n" + JSON.stringify(gradeReport).slice(0, 14000) + "\nFocus on weak categories and the student's specific mistakes. Use category feedback and targeted hints to address gaps. Match tone, vocabulary, and difficulty to the student's age and school grade."
    : "";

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
    "If a source file is supplied, use it as context and do not invent facts that contradict it.",
    gradeReport ? "When a grade report is supplied, prioritize weak categories and mistakes, incorporate relevant feedback and hints, and match tone and difficulty to the student's age and grade." : ""
  ].filter(Boolean).join("\n");

  const programmingSystem = [
    "Create complete, accurate study material in Markdown. Return the actual study material, not JSON.",
    "Explain the programming approach briefly, then provide complete working code in a fenced Markdown code block with the correct language identifier.",
    "Preserve code indentation and include short, age-appropriate explanations. Do not put code in a table.",
    "Adapt vocabulary and difficulty to the student's age and school grade.",
    "If a source file is supplied, use it as context and do not invent facts that contradict it.",
    gradeReport ? "Use the grade report to target weak categories and specific mistakes. Incorporate feedback and hints, and match tone and difficulty to the student's age and grade." : ""
  ].filter(Boolean).join("\n");

  const interactiveSystem = [
    "Create one complete, self-contained HTML document for the requested interactive learning activity.",
    "SANDBOX LIMITS: The page runs in an iframe with sandbox='allow-scripts' and NO allow-same-origin. Never use localStorage, sessionStorage, indexedDB, cookies, alert, confirm, prompt, fetch, XMLHttpRequest, external scripts, external fonts, external images, or window.open. These APIs and resources are forbidden and will fail. Keep all score and game state in plain JavaScript variables.",
    "DATA AND SCRIPT ORDER: Define every word, question, answer, and option in one plain JavaScript array named const gameData = [...] near the top of the main script. Place the main script at the very end of body, after all game controls, or wrap all initialization in a DOMContentLoaded handler.",
    "FIRST PAINT: All answer buttons, text inputs, and a Start or Next button must exist as real HTML DOM elements in the initial HTML. Do not create the only controls after a timer, promise, network call, or other asynchronous step. The game must be playable immediately after the first paint.",
    isVocabularyRequest ? "VOCABULARY GAME REQUIREMENT: Put at least three real, visible button elements in the initial HTML: at least two distinct answer choices plus a Next or Check button. Give each answer button its complete visible answer text in the HTML. Do not rely on JavaScript to create the first answer choices. Attach working click handlers after the DOM exists, and make every choice respond with feedback." : "INTERACTIVE CONTROLS: Include the complete initial controls in the HTML. For multiple-choice activities, include at least two answer-choice buttons plus a working submit or Next control; for other activities, include the appropriate visible input and its working control.",
    "INSTRUCTIONS: Include a short visible line beginning 'How to play:' that tells the student exactly what to click or type.",
    "DESIGN AND MOTION: Use a polished, responsive layout with readable high-contrast text, large easy-to-click buttons, and a kid-friendly visual style calibrated to the student's age and grade. Use only inline CSS and system fonts. Add subtle, purposeful CSS animations and transitions inside the activity itself: animate the activity's initial appearance, hover/pressed button states, correct/incorrect feedback, question or card changes, and score/progress updates where appropriate. Define at least one named @keyframes animation and use CSS transition properties on interactive controls. Keep motion quick and restrained (roughly 140–260ms), never make essential content depend on animation, avoid distracting continuous motion, and include a @media (prefers-reduced-motion: reduce) rule that disables or minimizes nonessential motion. All animation code must be self-contained in the returned HTML and work with the iframe sandbox.",
    "REFERENCE EXAMPLE (complete working structure):",
    '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vocabulary Challenge</title><style>body{margin:0;padding:24px;background:#172033;color:#f8fafc;font:18px system-ui,sans-serif}.game{max-width:620px;margin:24px auto;padding:24px;border-radius:18px;background:#263449}button{font:inherit;font-weight:700;padding:14px 18px;margin:6px;border:0;border-radius:12px;background:#fbbf24;color:#172033;cursor:pointer}button:focus-visible{outline:3px solid white;outline-offset:3px}#feedback{min-height:2em}</style></head><body><main class="game"><h1>Vocabulary Challenge</h1><p>How to play: Click the answer that best matches the word, then click Next.</p><p id="score">Score: 0</p><h2 id="question"></h2><div id="answers"><button type="button" data-answer="0">Kind and helpful</button><button type="button" data-answer="1">Very noisy</button><button type="button" data-answer="2">Hard to understand</button></div><p id="feedback" aria-live="polite"></p><button type="button" id="next">Next</button><script>const gameData=[{word:"benevolent",options:["Kind and helpful","Very noisy","Hard to understand"],answer:0}];let score=0;let current=0;let answered=false;const question=document.getElementById("question");const answers=document.getElementById("answers");const feedback=document.getElementById("feedback");const scoreLabel=document.getElementById("score");function render(){const item=gameData[current];question.textContent="What does "+item.word+" mean?";answers.querySelectorAll("button").forEach((button,index)=>{button.textContent=item.options[index];button.disabled=false;});feedback.textContent="";answered=false;scoreLabel.textContent="Score: "+score;}answers.addEventListener("click",event=>{const button=event.target.closest("button[data-answer]");if(!button||answered)return;answered=true;const correct=Number(button.dataset.answer)===gameData[current].answer;if(correct)score++;feedback.textContent=correct?"Correct!":"Not quite. Try the next word.";scoreLabel.textContent="Score: "+score;answers.querySelectorAll("button").forEach(button=>button.disabled=true);});document.getElementById("next").addEventListener("click",()=>{current=(current+1)%gameData.length;render();});render();</script></main></body></html>',
    "Adapt the example to the user's request and create a complete game with appropriate data, functioning event listeners, and working Start or Next controls. Never leave placeholder or empty controls.",
    "Include a Content-Security-Policy meta tag in head with exactly: default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'.",
    "Return only the HTML source, with html, head, and body elements. Do not wrap it in Markdown fences or add commentary.",
    gradeReport ? "Build practice around the student's weakest categories and mistakes, using feedback and hints. Match the activity's tone and difficulty to the student's age and grade." : ""
  ].filter(Boolean).join("\n");

  const userParts = [
    "Student age: " + (age === null ? "not provided" : String(age)),
    "School grade: " + grade,
    "Request: " + (instruction || "Create useful study material from the attached source."),
    source ? "Source material:\n" + source : "",
    imageDataUrl ? "An image is attached. Read its visible educational content and use it as source material." : "",
    gradeReportContext,
    attachedFileName ? "Attached file name: " + attachedFileName : ""
  ].filter(Boolean);
  const userContent = userParts.join("\n\n");

  const requestedMaterialType = typeof body.materialType === "string" ? body.materialType : detectMaterialType(instruction);
  if (["flashcards", "quiz", "studyPlan"].includes(requestedMaterialType)) {
    const materialType = requestedMaterialType;
    const requestedCount = materialType === "flashcards"
      ? Math.min(100, Math.max(1, Number(instruction.match(/\b(\d{1,3})\s+(?:flashcards?|cards?)\b/i)?.[1] || 15)))
      : materialType === "quiz"
        ? Math.min(50, Math.max(1, Number(instruction.match(/\b(\d{1,2})\s+(?:quiz\s+)?questions?\b/i)?.[1] || 10)))
        : Math.min(30, Math.max(1, Number(instruction.match(/\b(\d{1,2})\s*[- ]?days?\b/i)?.[1] || 7)));
    const itemSchemas = {
      flashcards: { type: "object", additionalProperties: false, required: ["front", "back"], properties: { front: { type: "string", }, back: { type: "string", } } },
      quiz: { type: "object", additionalProperties: false, required: ["prompt", "options", "answer", "explanation", "difficulty"], properties: { prompt: { type: "string", }, options: { type: "array", items: { type: "string", } }, answer: { type: "integer", minimum: 0, maximum: 3 }, explanation: { type: "string", }, difficulty: { type: "string", enum: ["Easy", "Medium", "Hard"] } } },
      studyPlan: { type: "object", additionalProperties: false, required: ["day", "label", "focus", "tasks", "minutes"], properties: { day: { type: "integer", minimum: 1 }, label: { type: "string", }, focus: { type: "string", }, tasks: { type: "array", items: { type: "string", } }, minutes: { type: "integer", minimum: 5, maximum: 120 } } }
    };
    const arrayKey = materialType === "flashcards" ? "flashcards" : materialType === "quiz" ? "questions" : "reviewPlan";
    const schema = { type: "object", additionalProperties: false, required: ["title", arrayKey], properties: { title: { type: "string", }, [arrayKey]: { type: "array", items: itemSchemas[materialType] } } };
    const typeInstructions = materialType === "flashcards"
      ? "Create only flashcards. Return a concise title and exactly " + requestedCount + " flashcards. Each front is a clear recall question or term; each back is a concise, accurate answer. Do not create chapters, notes, an overview, a study plan, quiz questions, or any other content."
      : materialType === "quiz"
        ? "Create only a quiz. Return a concise title and exactly " + requestedCount + " multiple-choice questions. Each question must have four distinct options, answer as a zero-based option index, a brief explanation, and difficulty. Do not create flashcards, chapters, an overview, a study plan, or any other content."
        : "Create only a study plan. Return a concise title and exactly " + requestedCount + " ordered days. Each day needs a label, focus, 2–5 actionable tasks, and an estimated duration in minutes. Do not create flashcards, chapters, an overview, quiz questions, or any other content.";
    const system = ["You create accurate, age-appropriate study material.", typeInstructions, "Use the student's age and grade to calibrate language and difficulty.", "Use supplied source material as the primary factual source. Do not invent facts that conflict with it.", gradeReport ? "Focus on weak categories and the student's mistakes. Use category feedback and targeted hints to address specific gaps, and keep tone and difficulty matched to age and grade." : "", "Return only the JSON object matching the supplied JSON schema."].filter(Boolean).join("\n");
    try {
      const requestContent = imageDataUrl ? [{ type: "text", text: userContent }, { type: "image_url", image_url: { url: imageDataUrl } }] : userContent;
      const response = await groqFetch("https://api.groq.com/openai/v1/chat/completions", {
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
      if (sendBusy(error, res)) return;
      console.error("[Study Material] Type-specific " + materialType + " generation failed:", error instanceof Error ? error.message : error);
      return res.status(502).json({ error: "Generation failed. Please try again." });
    }
  }

  if (body.materialType === "document") isInteractiveRequest = false;
  if (body.materialType === "interactive") isInteractiveRequest = true;
  let mode = isInteractiveRequest ? "interactive" : "document";
  let useProgrammingPrompt = isProgrammingRequest;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    let messageContent = "";
    let finishReason = null;

    try {
      const requestContent = imageDataUrl
        ? [{ type: "text", text: userContent }, { type: "image_url", image_url: { url: imageDataUrl } }]
        : userContent;
      const response = await groqFetch("https://api.groq.com/openai/v1/chat/completions", {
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

      console.log("[Study Material] Groq finish_reason (attempt " + attempt + "):", finishReason);
    } catch (error) {
      if (sendBusy(error, res)) return;
      console.error("[Study Material] Groq call failed (attempt " + attempt + "):", error instanceof Error ? error.message : error);
      if (mode === "interactive") {
        console.error("[Study Material] Interactive generation failed; retrying with a fresh HTML attempt.");
      } else if (useProgrammingPrompt) {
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
      if (mode === "interactive") {
        console.error("[Study Material] Interactive generation failed; retrying with a fresh HTML attempt.");
      } else if (useProgrammingPrompt) {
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
        const validation = validateInteractiveHtml(html, isVocabularyRequest);
        if (!validation.ok) throw new Error(validation.reason);
        const instrumentedHtml = injectInteractiveRuntimeReporter(html);
        const title = instrumentedHtml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g, "").trim()
          || instruction.slice(0, 120) || "Interactive Study Material";
        return res.status(200).json({ title, html: instrumentedHtml });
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
      if (mode === "interactive") {
        console.error("[Study Material] Interactive HTML validation failed; retrying.");
      } else if (useProgrammingPrompt) {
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

function validateInteractiveHtml(html, requireVocabularyChoices = false) {
  if (!html || !/<body\b[^>]*>[\s\S]*?<\/body>/i.test(html)) return { ok: false, reason: "Interactive HTML is missing a body element." };
  if (!/<(?:button|input)\b/i.test(html)) return { ok: false, reason: "Interactive HTML has no button or input controls." };
  const initialMarkup = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  if (requireVocabularyChoices) {
    const initialButtons = [...initialMarkup.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gi)];
    const labeledButtons = initialButtons.filter(match => match[1].replace(/<[^>]+>/g, "").trim().length > 0);
    if (labeledButtons.length < 3) return { ok: false, reason: "Vocabulary activities must include at least two labeled answer buttons and a Next or Check button in the initial HTML." };
  }
  const scriptBlocks = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(match => match[1]).filter(script => script.trim());
  const scripts = scriptBlocks.join("\n");
  if (!scripts.trim()) return { ok: false, reason: "Interactive HTML has no inline script." };
  try {
    for (const script of scriptBlocks) new Function(script);
  } catch (error) {
    return { ok: false, reason: "Interactive HTML contains a JavaScript syntax error: " + (error instanceof Error ? error.message : "invalid script") };
  }
  if (!/\b(?:const|let|var)\s+gameData\s*=\s*\[/i.test(scripts)) return { ok: false, reason: "Interactive HTML does not define gameData as a JavaScript array." };
  if (!/@keyframes\s+[\w-]+/i.test(html) || !/\btransition\s*:/i.test(html)) {
    return { ok: false, reason: "Interactive HTML must include a CSS keyframe animation and transitions for its interactive states." };
  }
  const forbidden = [
    /\blocalStorage\b/i, /\bsessionStorage\b/i, /\bindexedDB\b/i, /\bdocument\.cookie\b/i,
    /\b(?:window\.)?alert\s*\(/i, /\b(?:window\.)?confirm\s*\(/i, /\b(?:window\.)?prompt\s*\(/i,
    /\bfetch\s*\(/i, /\bXMLHttpRequest\b/i, /\bwindow\.open\s*\(/i,
    /<script\b[^>]*\bsrc\s*=/i, /<link\b[^>]*\bhref\s*=/i, /<img\b[^>]*\bsrc\s*=/i,
    /url\s*\(\s*['"]?https?:/i, /@import\s+url/i
  ];
  if (forbidden.some(pattern => pattern.test(html))) return { ok: false, reason: "Interactive HTML uses an API or external resource blocked by the sandbox." };
  return { ok: true, reason: "" };
}

function injectInteractiveRuntimeReporter(html) {
  const reporter = `<script>(function(){function report(message){try{console.error("[Flexus interactive game]",message);parent.postMessage({type:"flexus-interactive-error",message:String(message||"Unknown game error")},"*");}catch(_){}}window.onerror=function(message,source,line,column,error){report(error&&error.message?error.message:message||"A script error occurred");};window.addEventListener("unhandledrejection",function(event){var reason=event.reason;report(reason&&reason.message?reason.message:String(reason||"An asynchronous error occurred"));});function checkControls(){var controls=Array.prototype.slice.call(document.querySelectorAll("button,input"));var visible=controls.some(function(node){var style=window.getComputedStyle(node);var rect=node.getBoundingClientRect();return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;});if(visible){parent.postMessage({type:"flexus-interactive-ready"},"*");}else{report("No visible button or input appeared within 1.5 seconds.");}}if(document.readyState==="loading"){document.addEventListener("DOMContentLoaded",function(){setTimeout(checkControls,1500);},{once:true});}else{setTimeout(checkControls,1500);}})();</script>`;
  return html.replace(/<body\b[^>]*>/i, match => match + reporter);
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
