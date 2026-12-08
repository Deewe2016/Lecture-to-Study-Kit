import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { FileText, FolderOpen, Loader2, Maximize2, Minimize2, Paperclip, Save, Send, Upload, X } from 'lucide-react';
import { authenticatedFetch, getAccessToken, getStoredUser } from '@/lib/auth';
import { Marked } from 'marked';
import DOMPurify from 'dompurify';

type FileRow = { id: string; name: string; storage_path: string; size: number; type: string; created_at: string };
type DocumentRow = { id: string; title: string; content: unknown; updated_at: string };
type LibraryItem = { id: string; name: string; kind: 'file' | 'document'; file?: FileRow; document?: DocumentRow };
type RubricCategory = { name: string; weight: number; description: string; criteria: string[] };
type Rubric = { title: string; assignmentSummary: string; categories: RubricCategory[]; totalPoints: number };
type GradeCategory = { name: string; score: number; maxScore: number; feedback: string; status: string; hint?: string };
type GradeResult = { score: number; grade: string; summary: string; categories: GradeCategory[]; strengths: string[]; nextSteps: string[]; targetedHints: string[] };
type ChatMessage = { role: 'user' | 'assistant'; content: string };
type AnnotationScene = { elements?: Array<Record<string, any>> };
type AnnotationRow = { data?: { pages?: Record<string, AnnotationScene> } | null };

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

const markdownParser = new Marked({ gfm: true });
markdownParser.use({
  renderer: {
    hr() {
      return '';
    },
  },
});

type MathJaxApi = {
  startup?: { promise?: Promise<void> };
  typesetPromise?: (elements?: HTMLElement[]) => Promise<void>;
  typesetClear?: (elements?: HTMLElement[]) => void;
};

let mathJaxLoadPromise: Promise<void> | null = null;

function loadMathJax(): Promise<void> {
  const mathJaxWindow = window as Window & { MathJax?: MathJaxApi & Record<string, unknown> };
  if (mathJaxWindow.MathJax?.typesetPromise) return Promise.resolve();
  if (mathJaxLoadPromise) return mathJaxLoadPromise;

  mathJaxWindow.MathJax = {
    tex: {
      inlineMath: [['$', '$'], ['\\(', '\\)']],
      displayMath: [['$$', '$$'], ['\\[', '\\]']],
      processEscapes: true,
    },
    options: {
      skipHtmlTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
    },
    startup: { typeset: false },
  } as MathJaxApi & Record<string, unknown>;

  mathJaxLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-chtml.js';
    script.async = true;
    script.onload = () => {
      const mathJax = mathJaxWindow.MathJax;
      Promise.resolve(mathJax?.startup?.promise).then(() => resolve()).catch(reject);
    };
    script.onerror = () => {
      mathJaxLoadPromise = null;
      reject(new Error('MathJax could not be loaded.'));
    };
    document.head.appendChild(script);
  });

  return mathJaxLoadPromise;
}

function AssistantMarkdown({ content }: { content: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mathExpressions: string[] = [];
  const markdownWithMathPlaceholders = content.replace(
    /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<!\$)\$(?!\$)[^\n$]+\$)/g,
    expression => {
      const placeholder = `MATHJAX_PLACEHOLDER_${mathExpressions.length}_END`;
      mathExpressions.push(expression);
      return placeholder;
    },
  );
  let renderedMarkdown = markdownParser.parse(markdownWithMathPlaceholders) as string;
  mathExpressions.forEach((expression, index) => {
    const escapedExpression = expression.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    renderedMarkdown = renderedMarkdown.replace(
      `MATHJAX_PLACEHOLDER_${index}_END`,
      `<span class="mathjax-source">${escapedExpression}</span>`,
    );
  });
  const html = DOMPurify.sanitize(renderedMarkdown);

  useEffect(() => {
    let active = true;
    const container = containerRef.current;
    if (!container) return;

    loadMathJax()
      .then(() => {
        if (!active || !containerRef.current) return;
        const mathJax = (window as Window & { MathJax?: MathJaxApi }).MathJax;
        mathJax?.typesetClear?.([containerRef.current]);
        return mathJax?.typesetPromise?.([containerRef.current]);
      })
      .catch(error => console.error('Ask AI MathJax rendering failed:', error));

    return () => {
      active = false;
      const mathJax = (window as Window & { MathJax?: MathJaxApi }).MathJax;
      if (containerRef.current) mathJax?.typesetClear?.([containerRef.current]);
    };
  }, [html]);

  return <div ref={containerRef} className="ai-assistant-markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}

function flattenDocument(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(flattenDocument).join('\n');
  if (!value || typeof value !== 'object') return '';
  const item = value as Record<string, unknown>;
  const own = typeof item.text === 'string' ? item.text : '';
  const children = Array.isArray(item.content) ? flattenDocument(item.content) : '';
  const ops = Array.isArray(item.ops) ? item.ops.map((op: any) => typeof op?.insert === 'string' ? op.insert : '').join('') : '';
  return [own, children, ops].filter(Boolean).join('\n');
}

async function extractPdfText(file: File): Promise<string> {
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages: string[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push(content.items.filter((item: any) => typeof item.str === 'string').map((item: any) => item.str).join(' '));
  }
  return pages.join('\n\n').trim();
}

async function extractDocxText(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let endRecord = -1;
  for (let offset = Math.max(0, bytes.length - 65557); offset <= bytes.length - 22; offset += 1) {
    if (view.getUint32(offset, true) === 0x06054b50) endRecord = offset;
  }
  if (endRecord < 0) throw new Error('This Word document could not be opened.');
  const entryCount = view.getUint16(endRecord + 10, true);
  let cursor = view.getUint32(endRecord + 16, true);
  const decoder = new TextDecoder();
  let documentEntry: { method: number; compressedSize: number; localOffset: number } | null = null;
  for (let index = 0; index < entryCount; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.slice(cursor + 46, cursor + 46 + nameLength));
    if (name === 'word/document.xml') documentEntry = { method, compressedSize, localOffset };
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (!documentEntry) throw new Error('This Word document does not contain readable document text.');
  const local = documentEntry.localOffset;
  const nameLength = view.getUint16(local + 26, true);
  const extraLength = view.getUint16(local + 28, true);
  const dataStart = local + 30 + nameLength + extraLength;
  const compressed = bytes.slice(dataStart, dataStart + documentEntry.compressedSize);
  let xml: string;
  if (documentEntry.method === 0) {
    xml = decoder.decode(compressed);
  } else if (documentEntry.method === 8) {
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw' as CompressionFormat));
    xml = await new Response(stream).text();
  } else {
    throw new Error('This Word document uses an unsupported compression format.');
  }
  const parsed = new DOMParser().parseFromString(xml, 'application/xml');
  if (parsed.querySelector('parsererror')) throw new Error('This Word document contains invalid document data.');
  return Array.from(parsed.getElementsByTagName('w:p')).map(paragraph =>
    Array.from(paragraph.getElementsByTagName('w:t')).map(node => node.textContent || '').join('')
  ).join('\n').trim();
}

async function readZipEntries(file: File): Promise<Record<string, string>> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const decoder = new TextDecoder();
  let end = -1;
  for (let offset = Math.max(0, bytes.length - 65557); offset <= bytes.length - 22; offset += 1) {
    if (view.getUint32(offset, true) === 0x06054b50) end = offset;
  }
  if (end < 0) throw new Error('This Office document could not be opened.');
  let cursor = view.getUint32(end + 16, true);
  const count = view.getUint16(end + 10, true);
  const entries: Record<string, string> = {};
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.slice(cursor + 46, cursor + 46 + nameLength));
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.slice(dataStart, dataStart + compressedSize);
    if (method === 0) entries[name] = decoder.decode(compressed);
    else if (method === 8) {
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw' as CompressionFormat));
      entries[name] = await new Response(stream).text();
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function xmlDocument(xml: string): Document {
  const parsed = new DOMParser().parseFromString(xml, 'application/xml');
  if (parsed.querySelector('parsererror')) throw new Error('This Office document contains invalid XML.');
  return parsed;
}

async function extractPptxText(file: File): Promise<string> {
  const entries = await readZipEntries(file);
  const slides = Object.keys(entries).filter(name => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => Number(a.match(/slide(\d+)/i)?.[1]) - Number(b.match(/slide(\d+)/i)?.[1]));
  if (!slides.length) throw new Error('No readable slides were found in this PowerPoint file.');
  return slides.map((name, index) => {
    const parsed = xmlDocument(entries[name]);
    const lines = Array.from(parsed.getElementsByTagName('a:p')).map(paragraph =>
      Array.from(paragraph.getElementsByTagName('a:t')).map(node => node.textContent || '').join('')
    ).filter(Boolean);
    return 'Slide ' + (index + 1) + '\n' + lines.join('\n');
  }).join('\n\n');
}

async function extractXlsxText(file: File): Promise<string> {
  const entries = await readZipEntries(file);
  const shared = entries['xl/sharedStrings.xml']
    ? Array.from(xmlDocument(entries['xl/sharedStrings.xml']).getElementsByTagName('si')).map(item =>
      Array.from(item.getElementsByTagName('t')).map(node => node.textContent || '').join('')
    ) : [];
  const sheetNames = Object.keys(entries).filter(name => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((a, b) => Number(a.match(/sheet(\d+)/i)?.[1]) - Number(b.match(/sheet(\d+)/i)?.[1]));
  if (!sheetNames.length) throw new Error('No readable worksheets were found in this Excel file.');
  return sheetNames.map((name, sheetIndex) => {
    const parsed = xmlDocument(entries[name]);
    const rows = Array.from(parsed.getElementsByTagName('row')).map(row =>
      Array.from(row.getElementsByTagName('c')).map(cell => {
        const value = cell.getElementsByTagName('v')[0]?.textContent || '';
        return cell.getAttribute('t') === 's' ? (shared[Number(value)] || '') : value;
      }).join(' | ')
    );
    return 'Worksheet ' + (sheetIndex + 1) + '\n' + rows.join('\n');
  }).join('\n\n');
}

function extractCsvText(text: string): string {
  return text.split(/\r?\n/).filter(line => line.length).map(line => {
    const cells: string[] = [];
    let value = '', quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (char === '"' && line[index + 1] === '"' && quoted) { value += '"'; index += 1; }
      else if (char === '"') quoted = !quoted;
      else if (char === ',' && !quoted) { cells.push(value.trim()); value = ''; }
      else value += char;
    }
    cells.push(value.trim());
    return cells.join(' | ');
  }).join('\n');
}

async function extractFileText(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (file.type === 'application/pdf' || name.endsWith('.pdf')) return extractPdfText(file);
  if (name.endsWith('.docx')) return extractDocxText(file);
  if (name.endsWith('.pptx')) return extractPptxText(file);
  if (name.endsWith('.xlsx')) return extractXlsxText(file);
  if (name.endsWith('.csv')) return extractCsvText(await file.text());
  if (name.endsWith('.json')) return JSON.stringify(JSON.parse(await file.text()), null, 2);
  if (/\.(txt|md)$/i.test(name) || file.type.startsWith('text/')) return file.text();
  throw new Error('Supported uploads are PDF, DOCX, PPTX, XLSX, TXT, MD, JSON, CSV, PNG, JPG, and JPEG. MP4 files are preview-only.');
}

async function imageDataUrl(file: File): Promise<string> {
  if (file.size > 3 * 1024 * 1024) throw new Error('Please choose an image smaller than 3 MB.');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read this image.'));
    reader.onerror = () => reject(new Error('Could not read this image.'));
    reader.readAsDataURL(file);
  });
}

export default function AiAssistantPage() {
  const user = getStoredUser();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const assistantPageRef = useRef<HTMLElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const syncFullscreen = () => setIsFullscreen(document.fullscreenElement === assistantPageRef.current);
    document.addEventListener('fullscreenchange', syncFullscreen);
    return (
    <main ref={assistantPageRef} className={`workspace-main mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-4 py-5 md:px-8 ${isFullscreen ? 'fixed inset-0 z-[100] h-dvh max-w-none overflow-y-auto bg-background' : ''}`}>
      <header className="mb-5 flex items-center justify-between gap-4"><div><p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Flexus workspace</p><h1 className="mt-1 text-2xl font-semibold tracking-tight">AI Assistant</h1></div><button type="button" onClick={() => void toggleFullscreen()} aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} className="focus-ring inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-secondary">{isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button></header>
      {(!user?.age || !user?.grade) && <div className="mb-4 rounded-lg border border-border bg-secondary/40 px-4 py-3 text-sm text-muted-foreground">Set your age and grade in Settings so responses can be calibrated to your level.{' '}<Link href="/settings" className="font-medium text-foreground underline underline-offset-4 hover:opacity-80">Go to Settings</Link></div>}
      <section className="flex min-h-[65vh] flex-1 flex-col">
        <div className="flex-1 space-y-6 pb-6">
          {chatMessages.length === 0 && <div className="mx-auto mt-16 max-w-xl text-center"><h2 className="text-xl font-semibold">What would you like to work on?</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">Ask a study question, get help with an assignment, or attach a file to summarize, discuss, or grade.</p></div>}
          {chatMessages.map((message, index) => message.role === 'user' ? <div key={index} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-primary px-4 py-3 text-[15px] leading-6 text-primary-foreground"><p className="whitespace-pre-wrap">{message.content}</p></div> : <article key={index} className="min-w-0 max-w-4xl text-[15px] leading-7 text-foreground"><AssistantMarkdown content={message.content} /></article>)}
          {rubric && <article className="max-w-4xl rounded-xl border border-border bg-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">{rubric.title}</h2><p className="mt-1 text-sm text-muted-foreground">{rubric.assignmentSummary}</p></div><span className="rounded-lg bg-secondary px-3 py-2 text-sm font-semibold tabular-nums">{rubric.totalPoints} points</span></div>
            <div className="mt-4 space-y-3">{rubric.categories.map((category, index) => <section key={category.name + index} className="rounded-lg border border-border p-4"><div className="flex items-center justify-between gap-3"><h3 className="font-semibold">{category.name}</h3><span className="text-sm text-muted-foreground">{category.weight}%</span></div><p className="mt-1 text-sm leading-6 text-muted-foreground">{category.description}</p><ul className="mt-3 list-disc space-y-1 pl-5 text-sm leading-6">{category.criteria.map((criterion, criterionIndex) => <li key={criterionIndex}>{criterion}</li>)}</ul></section>)}</div>
            <div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={() => void saveToFiles('rubric')} disabled={saving !== null} className="focus-ring inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-secondary disabled:opacity-50"><Save size={15} /> {saving === 'rubric' ? 'Saving…' : 'Save Rubric to Files'}</button><button type="button" onClick={() => void gradeThis()} disabled={busy || chatBusy} className="focus-ring h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? 'Grading…' : 'Grade This'}</button></div>
          </article>}
          {gradeResult && <article className="max-w-4xl rounded-xl border border-border bg-card p-5">
            <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Overall result</p><div className="mt-1 flex items-baseline gap-2"><span className="text-3xl font-semibold tabular-nums">{gradeResult.score}%</span><span className="text-lg font-medium text-muted-foreground">{gradeResult.grade}</span></div></div><p className="max-w-xl text-sm leading-6 text-muted-foreground">{gradeResult.summary}</p></div>
            <div className="mt-4 space-y-3">{gradeResult.categories.map((category, index) => <section key={category.name + index} className="rounded-lg border border-border p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{category.name}</h3><span className="text-sm font-semibold tabular-nums">{category.score}/{category.maxScore}</span></div><p className="mt-2 text-sm leading-6 text-muted-foreground">{category.feedback}</p>{category.status && <p className="mt-2 text-xs font-medium text-muted-foreground">Status: {category.status}</p>}</section>)}</div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2"><section className="rounded-lg bg-secondary/40 p-4"><h3 className="text-sm font-semibold">Strengths</h3><ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-muted-foreground">{gradeResult.strengths.map((item, index) => <li key={index}>{item}</li>)}</ul></section><section className="rounded-lg bg-secondary/40 p-4"><h3 className="text-sm font-semibold">Next steps</h3><ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-muted-foreground">{gradeResult.nextSteps.map((item, index) => <li key={index}>{item}</li>)}</ul></section></div>
            {gradeResult.targetedHints?.length > 0 && <section className="mt-4 rounded-lg border border-primary/30 p-4"><h3 className="text-sm font-semibold">Targeted hints</h3><p className="mt-1 text-xs text-muted-foreground">Use these prompts to improve your work without being given the full answer.</p><ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6">{gradeResult.targetedHints.map((hint, index) => <li key={index}>{hint}</li>)}</ul></section>}
            <button type="button" onClick={() => void saveToFiles('grade')} disabled={saving !== null} className="focus-ring mt-4 inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-secondary disabled:opacity-50"><Save size={15} /> {saving === 'grade' ? 'Saving…' : 'Save Grade Report'}</button>
          </article>}
          {(busy || chatBusy) && <p className="text-sm text-muted-foreground">Thinking…</p>}
          {error && <p role="alert" className="max-w-4xl rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
          {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
        </div>
        <div className="sticky bottom-0 border-t border-border bg-background/95 pb-3 pt-3 backdrop-blur">
          {sourceName && <div className="mb-3 flex max-w-full items-center gap-2"><div className="inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-sm"><FileText size={14} className="shrink-0 text-muted-foreground" /><span className="max-w-[min(65vw,420px)] truncate font-medium">{sourceName}</span>{annotationContext && <span className="hidden text-xs text-muted-foreground sm:inline">Annotations included</span>}<button type="button" aria-label="Remove attached file" onClick={() => { setSourceText(''); setSourceImageDataUrl(''); setSourceName(''); setAnnotationContext(''); setRubric(null); setGradeResult(null); setGradeCompletedAt(''); setReportAssignmentName(''); setNotice(''); setError(''); }} className="rounded-full p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground"><X size={14} /></button></div></div>}
          <form onSubmit={sendMessage} className="relative flex items-end gap-2 rounded-2xl border border-input bg-card p-2 shadow-sm">
            <div className="relative"><button type="button" onClick={() => setAttachMenuOpen(open => !open)} disabled={busy || chatBusy} aria-label="Attach a file" title="Attach a file" className="focus-ring inline-flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-50"><Paperclip size={18} /></button>
              {attachMenuOpen && <div className="absolute bottom-12 left-0 z-20 w-52 rounded-xl border border-border bg-card p-1 shadow-xl"><button type="button" onClick={() => { setAttachMenuOpen(false); fileInputRef.current?.click(); }} disabled={busy || chatBusy} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-secondary disabled:opacity-50"><Upload size={15} /> Upload from computer</button><button type="button" onClick={() => { setAttachMenuOpen(false); void loadLibrary(); }} disabled={busy || chatBusy || loadingLibrary} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-secondary disabled:opacity-50">{loadingLibrary ? <Loader2 className="animate-spin" size={15} /> : <FolderOpen size={15} />} Choose from Files</button></div>}
            </div>
            <input ref={fileInputRef} type="file" accept=".pdf,.docx,.pptx,.xlsx,.txt,.md,.json,.csv,.png,.jpg,.jpeg" className="hidden" onChange={chooseUpload} />
            <textarea value={chatInput} onChange={event => setChatInput(event.target.value)} rows={1} disabled={busy || chatBusy} placeholder="Message AI Assistant…" className="focus-ring max-h-36 min-h-10 flex-1 resize-y bg-transparent px-2 py-2 text-[15px] leading-6 outline-none placeholder:text-muted-foreground disabled:opacity-60" />
            <button type="submit" disabled={!chatInput.trim() || busy || chatBusy} aria-label="Send message" className="focus-ring inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-50"><Send size={17} /></button>
          </form>
          <p className="mt-2 text-center text-xs text-muted-foreground">Study support, explanations, writing feedback, and assignment grading</p>
        </div>
      </section>
      {libraryOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setLibraryOpen(false); }}>
        <div role="dialog" aria-modal="true" aria-labelledby="assistant-files-title" className="max-h-[80vh] w-full max-w-xl overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
          <div className="flex items-center justify-between border-b border-border px-5 py-4"><div><h3 id="assistant-files-title" className="font-semibold">Choose from Files</h3><p className="mt-1 text-xs text-muted-foreground">Select a file to attach to this conversation.</p></div><button type="button" onClick={() => setLibraryOpen(false)} aria-label="Close file picker" className="rounded-md p-2 hover:bg-secondary"><X size={17} /></button></div>
          <div className="max-h-[60vh] overflow-y-auto p-3">
            {libraryItems.length === 0 ? <p className="p-5 text-center text-sm text-muted-foreground">No supported files or documents were found.</p> : libraryItems.map(item => <button key={item.kind + item.id} type="button" onClick={() => void chooseLibraryItem(item)} disabled={busy} className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left hover:bg-secondary disabled:opacity-50"><FileText size={17} className="shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate text-sm">{item.name}</span><span className="text-xs text-muted-foreground">{item.kind === 'document' ? 'Flexus document' : 'File'}</span></button>)}
          </div>
        </div>
      </div>}
    </main>
  );
}
