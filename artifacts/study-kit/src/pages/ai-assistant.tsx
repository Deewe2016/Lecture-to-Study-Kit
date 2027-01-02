import {workspaceIntent} from "@/lib/workspace"
import {openDraft,readDraft} from "@/lib/study-draft"
import {revisionRequest} from "@/lib/revision"
import { aiFetch } from "@/lib/ai-fetch";
import {TopicTag} from '@/components/study-tools'
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { FileText, FolderOpen, Loader2, Maximize2, MessageCircle, Minimize2, MoreHorizontal, Pencil, Plus, Send, Trash2, Upload, X } from 'lucide-react';
import { authenticatedFetch, getAccessToken, getStoredUser } from '@/lib/auth';
import { Marked } from 'marked';
import { saveKit, type StoredKit } from '@/lib/kit-store';
import DOMPurify from 'dompurify';
import SavedCreationPreview from '@/components/saved-creation-preview';

type FileRow = { id: string; name: string; storage_path: string; size: number; type: string; created_at: string };
type DocumentRow = { id: string; title: string; content: unknown; updated_at: string };
type LibraryItem = { id: string; name: string; kind: 'file' | 'document'; file?: FileRow; document?: DocumentRow };
type RubricCategory = { name: string; weight: number; description: string; criteria: string[] };
type Rubric = { title: string; assignmentSummary: string; categories: RubricCategory[]; totalPoints: number };
type GradeCategory = { name: string; score: number; maxScore: number; feedback: string; status: string; hint?: string };
type GradeResult = { score: number; grade: string; summary: string; categories: GradeCategory[]; strengths: string[]; nextSteps: string[]; targetedHints: string[] };
type ChatMessage = { role: 'user' | 'assistant'; content: string };
type AssistantCreation = { id: string; type: 'flashcards' | 'quiz' | 'plan' | 'document' | 'interactive'; title: string; content: any; created_at: string };
type AssistantSession = { id: string; user_id: string; title: string; type: 'grade' | 'create'; file_name: string | null; rubric: Rubric | null; result: Record<string, any> | null; chat_messages: ChatMessage[]; creations: AssistantCreation[]; created_at: string; updated_at: string };
type AnnotationScene = { elements?: Array<Record<string, any>> };
type AnnotationRow = { data?: { pages?: Record<string, AnnotationScene> } | null };

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

function recordStudyActivity(kind: 'graded' | 'created', refId: string) {
  const user = getStoredUser();
  if (!user?.id) return;
  const now = new Date();
  const day = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  void authenticatedFetch(SUPABASE_URL + '/rest/v1/study_activity', {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ user_id: user.id, kind, ref_id: refId, count: 1, day }),
  }).catch(error => console.error('[Flexus] Could not log study activity:', error));
}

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

function sanitizeSavedInteractiveHtml(value: string): string {
  const sanitized = DOMPurify.sanitize(String(value || ''), { WHOLE_DOCUMENT: true, ADD_TAGS: ['script'], FORBID_TAGS: ['iframe', 'object', 'embed', 'base', 'form'], FORBID_ATTR: ['srcdoc', 'formaction'] }) as string;
  const parsed = new DOMParser().parseFromString(sanitized, 'text/html');
  parsed.querySelectorAll('script[src], link[href], base, iframe, object, embed, form').forEach(node => node.remove());
  parsed.querySelectorAll('meta[http-equiv="Content-Security-Policy"]').forEach(node => node.remove());
  const head = parsed.head || parsed.querySelector('head');
  if (head) {
    const csp = parsed.createElement('meta');
    csp.httpEquiv = 'Content-Security-Policy';
    csp.content = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'";
    head.prepend(csp);
  }
  return '<!doctype html>' + parsed.documentElement.outerHTML;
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
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  const toggleFullscreen = async () => {
    if (document.fullscreenElement === assistantPageRef.current) {
      await document.exitFullscreen();
    } else if (assistantPageRef.current?.requestFullscreen) {
      await assistantPageRef.current.requestFullscreen();
    }
  };
  const [sourceText, setSourceText] = useState('');
  const [sourceImageDataUrl, setSourceImageDataUrl] = useState('');
  const [sourceName, setSourceName] = useState('');
  const [sourceFileId, setSourceFileId] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [annotationContext, setAnnotationContext] = useState('');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [rubric, setRubric] = useState<Rubric | null>(null);
  const [gradeResult, setGradeResult] = useState<GradeResult | null>(null);
  const [gradeCompletedAt, setGradeCompletedAt] = useState('');
  const [reportAssignmentName, setReportAssignmentName] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const [askPanelOpen, setAskPanelOpen] = useState(false);
  const [assistantTab, setAssistantTab] = useState<'grade' | 'create'>(() => new URLSearchParams(window.location.search).get('tab') === 'create' || new URLSearchParams(window.location.search).has('prompt') ? 'create' : 'grade');
  const [createPrompt, setCreatePrompt] = useState(() => new URLSearchParams(window.location.search).get('prompt') || '');
  const [createBusy, setCreateBusy] = useState(false);
  const [createProgress, setCreateProgress] = useState('');
  const [createError, setCreateError] = useState('');
  const [createErrorDetail, setCreateErrorDetail] = useState('');
  const [generatedInteractiveHtml, setGeneratedInteractiveHtml] = useState('');
  const interactiveFrameRef = useRef<HTMLIFrameElement>(null);
  const [interactiveRuntimeFailed, setInteractiveRuntimeFailed] = useState(false);
  const [generatedInteractiveTitle, setGeneratedInteractiveTitle] = useState('');
  const [creations, setCreations] = useState<AssistantCreation[]>([]);
  const [activeCreationId, setActiveCreationId] = useState('');
  const [useGradeReport, setUseGradeReport] = useState(true);
  const [flashcardIndex, setFlashcardIndex] = useState(0);
  const [flashcardFlipped, setFlashcardFlipped] = useState(false);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [choosing,setChoosing]=useState(()=>{
    const params=new URLSearchParams(window.location.search);
    return !params.get('tab') && !params.get('gradeReportId') && !readDraft('assistant') && !params.get('prompt');
  });
  const [gradeReply,setGradeReply]=useState('');
  const [revision,setRevision]=useState('');
  const [clarifications,setClarifications]=useState<string[]>([]);
  const chooseMode=(mode:'grade'|'create')=>{
    setAssistantTab(mode);setChoosing(false);
    const next=new URL(window.location.href);
    next.searchParams.set('tab',mode);
    window.history.replaceState({},'',next);
  };
  const [showInteractiveCode, setShowInteractiveCode] = useState(false);
  const [interactiveSaving, setInteractiveSaving] = useState(false);
  const [sessions, setSessions] = useState<AssistantSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState('');
  const [sessionTitle, setSessionTitle] = useState('');
  const [sessionMenuId, setSessionMenuId] = useState('');
  const [sessionSaveStatus, setSessionSaveStatus] = useState<'saved' | 'saving' | 'error' | ''>('');
  const [sessionLoading, setSessionLoading] = useState(false);
  const skipSessionAutosaveRef = useRef(false);

  useEffect(() => {
    if (!generatedInteractiveHtml || showInteractiveCode) return;
    setInteractiveRuntimeFailed(false);
    let ready = false;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== interactiveFrameRef.current?.contentWindow) return;
      if (event.data?.type === 'flexus-interactive-ready') ready = true;
      if (event.data?.type === 'flexus-interactive-error') {
        console.error('[Flexus] Interactive material runtime error:', event.data.message);
        setInteractiveRuntimeFailed(true);
      }
    };
    window.addEventListener('message', onMessage);
    const timer = window.setTimeout(() => {
      if (!ready) {
        console.error('[Flexus] Interactive material did not report visible controls within 1.5 seconds.');
        setInteractiveRuntimeFailed(true);
      }
    }, 1900);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
    };
  }, [generatedInteractiveHtml, showInteractiveCode]);

  const sessionHeaders = () => ({ apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' });
  const sessionUrl = SUPABASE_URL + '/rest/v1/assistant_sessions';
  const sessionPayload = () => ({
    title: sessionTitle || (sourceName ? sourceName + ' - ' + new Date().toLocaleDateString() : 'Assistant session'),
    type: assistantTab,
    file_name: sourceName || null,
    rubric,
    result: { ...(sessions.find(item => item.id === activeSessionId)?.result || {}), gradeResult, clarifications, gradeCompletedAt, sourceText, sourceImageDataUrl, annotationContext, sourceFileId, sourceUrl, reportAssignmentName, createPrompt, generatedInteractiveHtml: null, generatedInteractiveTitle, useGradeReport, assistantTab, activeCreationId },
    chat_messages: chatMessages,
    creations,
  });
  const refreshSessions = async () => {
    if (!user?.id) return [];
    const response = await authenticatedFetch(sessionUrl + '?select=*&user_id=eq.' + encodeURIComponent(user.id) + '&order=updated_at.desc', { headers: { apikey: SUPABASE_ANON_KEY } });
    const rows = await response.json().catch(() => []);
    if (!response.ok || !Array.isArray(rows)) throw new Error('Could not load Assistant history.');
    setSessions(rows as AssistantSession[]);
    return rows as AssistantSession[];
  };
  const createAssistantSession = async (type: 'grade' | 'create', title: string, patch: Record<string, unknown> = {}) => {
    if (!user?.id) throw new Error('Please sign in to save Assistant history.');
    setSessionSaveStatus('saving');
    const currentPayload = sessionPayload();
    const mergedPayload = {
      ...currentPayload,
      ...patch,
      result: {
        ...(currentPayload.result as Record<string, unknown>),
        ...((patch.result || {}) as Record<string, unknown>),
      },
      creations: (patch.creations as AssistantCreation[] | undefined) || currentPayload.creations,
      user_id: user.id,
      type,
      title,
    };

    // Keep generated material in the session the student is already using.
    // This preserves its grading result, rubric, source file, and chat history.
    if (activeSessionId) {
      const response = await authenticatedFetch(
        sessionUrl + '?id=eq.' + encodeURIComponent(activeSessionId) + '&user_id=eq.' + encodeURIComponent(user.id),
        { method: 'PATCH', headers: sessionHeaders(), body: JSON.stringify(mergedPayload) },
      );
      if (!response.ok) {
        const responseBody = await response.text().catch(() => '');
        let supabaseError: any = null;
        try { supabaseError = responseBody ? JSON.parse(responseBody) : null; } catch { supabaseError = { message: responseBody }; }
        setSessionSaveStatus('error');
        throw Object.assign(new Error('Could not update this Assistant session.'), { statusCode: response.status, responseBody, supabaseError });
      }
      const updated = { ...mergedPayload, id: activeSessionId, created_at: sessions.find(item => item.id === activeSessionId)?.created_at || new Date().toISOString(), updated_at: new Date().toISOString() } as AssistantSession;
      setSessionTitle(title);
      setSessions(previous => previous.map(item => item.id === activeSessionId ? updated : item).sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
      localStorage.setItem('flexus-last-assistant-session-' + user.id, activeSessionId);
      setSessionSaveStatus('saved');
      return updated;
    }

    const response = await authenticatedFetch(sessionUrl + '?select=*', { method: 'POST', headers: { ...sessionHeaders(), Prefer: 'return=representation' }, body: JSON.stringify(mergedPayload) });
    const responseBody = await response.text().catch(() => '');
    let rows: any[] = [];
    let supabaseError: any = null;
    try { rows = responseBody ? JSON.parse(responseBody) : []; } catch { supabaseError = { message: responseBody }; }
    if (!response.ok || !rows?.[0]?.id) {
      if (!supabaseError && responseBody) supabaseError = !Array.isArray(rows) && rows ? rows : { message: responseBody };
      setSessionSaveStatus('error');
      throw Object.assign(new Error('Could not save this Assistant session.'), { statusCode: response.status, responseBody, supabaseError });
    }
    const created = rows[0] as AssistantSession;
    setActiveSessionId(created.id); setSessionTitle(created.title);
    setSessions(previous => [created, ...previous.filter(item => item.id !== created.id)]);
    localStorage.setItem('flexus-last-assistant-session-' + user.id, created.id);
    setSessionSaveStatus('saved');
    return created;
  };
  const openSession = async (session: AssistantSession) => {
    setChoosing(false);setRevision('');setGradeReply('');setClarifications(Array.isArray(session.result?.clarifications)?session.result.clarifications:[]);
    skipSessionAutosaveRef.current = activeSessionId !== session.id;
    assistantPageRef.current?.scrollIntoView({block:'start'});
    setSessionLoading(true); setError(''); setCreateError(''); setCreateErrorDetail(''); setActiveSessionId(session.id); setSessionTitle(session.title); setAssistantTab(session.result?.assistantTab || (session.rubric && session.result?.gradeResult ? 'grade' : session.type));
    const result = session.result || {};
    setSourceName(session.file_name || ''); setSourceText(String(result.sourceText || '')); setSourceImageDataUrl(String(result.sourceImageDataUrl || ''));
    setAnnotationContext(String(result.annotationContext || '')); setSourceFileId(String(result.sourceFileId || '')); setSourceUrl(String(result.sourceUrl || ''));
    setRubric(session.rubric || null); setGradeResult((result.gradeResult || null) as GradeResult | null); setGradeCompletedAt(String(result.gradeCompletedAt || ''));
    setReportAssignmentName(String(result.reportAssignmentName || '')); setCreatePrompt(String(result.createPrompt || ''));
    const storedCreations = Array.isArray(session.creations) ? session.creations : [];
    const legacyCreation: AssistantCreation | null = storedCreations.length ? null
      : result.createdDocumentId ? { id: 'legacy-document-' + String(result.createdDocumentId), type: 'document', title: String(result.createdTitle || session.title || 'Study document'), content: { documentId: result.createdDocumentId }, created_at: String(session.updated_at || session.created_at) }
      : result.createdKitId ? { id: 'legacy-kit-' + String(result.createdKitId), type: 'document', title: String(result.createdTitle || session.title || 'Study material'), content: { kitId: result.createdKitId }, created_at: String(session.updated_at || session.created_at) }
      : result.generatedInteractiveHtml ? { id: 'legacy-interactive-' + session.id, type: 'interactive', title: String(result.generatedInteractiveTitle || session.title || 'Interactive material'), content: sanitizeSavedInteractiveHtml(String(result.generatedInteractiveHtml)), created_at: String(session.updated_at || session.created_at) }
      : null;
    const savedCreations = (storedCreations.length ? storedCreations : legacyCreation ? [legacyCreation] : []).map((item:AssistantCreation) =>
      item.type==='flashcards' && item.content?.documentId && !item.content.flashcards?.some((c:any)=>c?.front||c?.question)
        ? {...item,type:'document' as const} : item);
    setCreations(savedCreations);
    const latestCreation = savedCreations.find(item => item.id === String(result.activeCreationId || '')) || savedCreations.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    setActiveCreationId(latestCreation?.id || '');
    setGeneratedInteractiveHtml(latestCreation?.type === 'interactive' ? sanitizeSavedInteractiveHtml(String(latestCreation.content || '')) : '');
    setGeneratedInteractiveTitle(latestCreation?.type === 'interactive' ? latestCreation.title : '');
    setUseGradeReport(result.useGradeReport !== false);
    setFlashcardIndex(0); setFlashcardFlipped(false); setQuizAnswers({});
    setChatMessages(Array.isArray(session.chat_messages) ? session.chat_messages : []); setChatInput('');
    setNotice(''); setSessionSaveStatus('saved'); setAskPanelOpen(Boolean(session.chat_messages?.length));
    localStorage.setItem('flexus-last-assistant-session-' + session.user_id, session.id);
    const restoredUrl = new URL(window.location.href); restoredUrl.searchParams.set('session', session.id); restoredUrl.searchParams.set('tab', session.result?.assistantTab || session.type); restoredUrl.searchParams.delete('sessionId'); window.history.replaceState({}, '', restoredUrl.toString());
    setSessionLoading(false);
  };
  const startNewSession = () => {
    setChoosing(true);setRevision('');setAskPanelOpen(false);
    assistantPageRef.current?.scrollIntoView({block:'start'});
    setError(''); setCreateError(''); setCreateErrorDetail('');
    if (user?.id) localStorage.removeItem('flexus-last-assistant-session-' + user.id);
    window.history.replaceState({},'',window.location.pathname);
    setActiveSessionId(''); setSessionTitle(''); setSessionMenuId('');
    setSourceText(''); setSourceImageDataUrl(''); setSourceName(''); setSourceFileId(''); setSourceUrl(''); setAnnotationContext('');
    setRubric(null); setGradeResult(null);setGradeReply('');setClarifications([]); setGradeCompletedAt(''); setReportAssignmentName(''); setChatMessages([]); setChatInput('');
    setCreatePrompt(''); setGeneratedInteractiveHtml(''); setGeneratedInteractiveTitle(''); setCreations([]); setActiveCreationId(''); setUseGradeReport(true); setFlashcardIndex(0); setFlashcardFlipped(false); setQuizAnswers({}); setError(''); setCreateError(''); setCreateErrorDetail(''); setNotice(''); setSessionSaveStatus('');
    setAssistantTab('grade');
  };
  const renameSession = async (session: AssistantSession) => {
    const next = window.prompt('Rename session', session.title)?.trim();
    if (!next || next === session.title) return;
    const response = await authenticatedFetch(sessionUrl + '?id=eq.' + encodeURIComponent(session.id) + '&user_id=eq.' + encodeURIComponent(user?.id || ''), { method: 'PATCH', headers: sessionHeaders(), body: JSON.stringify({ title: next }) });
    if (!response.ok) { setSessionSaveStatus('error'); return; }
    setSessions(previous => previous.map(item => item.id === session.id ? { ...item, title: next } : item));
    if (activeSessionId === session.id) setSessionTitle(next);
    setSessionMenuId('');
  };
  const deleteSession = async (session: AssistantSession) => {
    if (!window.confirm('Delete this Assistant session?')) return;
    const response = await authenticatedFetch(sessionUrl + '?id=eq.' + encodeURIComponent(session.id) + '&user_id=eq.' + encodeURIComponent(user?.id || ''), { method: 'DELETE', headers: { apikey: SUPABASE_ANON_KEY } });
    if (!response.ok) { setSessionSaveStatus('error'); return; }
    setSessions(previous => previous.filter(item => item.id !== session.id));
    if (activeSessionId === session.id) startNewSession();
    setSessionMenuId('');
  };
  const addSessionToFiles = async (session: AssistantSession) => {
    if (!session.rubric || !session.result?.gradeResult || !user?.id) return;
    const result = session.result;
    const report = { type: 'grade-report', sessionId: session.id, assignmentName: session.title, sourceFileName: session.file_name || '', sourceFileId: result.sourceFileId || '', sourceUrl: result.sourceUrl || '', sourceFileContent: result.sourceText || '', annotations: result.annotationContext || '', rubric: session.rubric, grade: result.gradeResult, feedback: { summary: result.gradeResult.summary, categories: result.gradeResult.categories, strengths: result.gradeResult.strengths, nextSteps: result.gradeResult.nextSteps }, hints: result.gradeResult.targetedHints || [], gradedAt: result.gradeCompletedAt || session.updated_at };
    const name = session.title + ' - Grade Report.json'; const file = new File([JSON.stringify(report, null, 2)], name, { type: 'application/json' });
    try {
      const rootResponse = await authenticatedFetch(SUPABASE_URL + '/rest/v1/folders?select=id&owner_id=eq.' + encodeURIComponent(user.id) + '&parent_folder_id=is.null&name=eq.My%20Files&limit=1', { headers: { apikey: SUPABASE_ANON_KEY } });
      let roots = await rootResponse.json().catch(() => []); if (!rootResponse.ok) throw new Error('Could not find your My Files folder.');
      let folderId = roots?.[0]?.id;
      if (!folderId) { const createdRoot = await authenticatedFetch(SUPABASE_URL + '/rest/v1/folders?select=id', { method: 'POST', headers: { ...sessionHeaders(), Prefer: 'return=representation' }, body: JSON.stringify({ name: 'My Files', owner_id: user.id, parent_folder_id: null }) }); roots = await createdRoot.json().catch(() => []); if (!createdRoot.ok || !roots?.[0]?.id) throw new Error('Could not create your My Files folder.'); folderId = roots[0].id; }
      const storagePath = user.id + '/' + folderId + '/' + Date.now() + '-' + name.replace(/[^a-zA-Z0-9._-]+/g, '_');
      const upload = await authenticatedFetch(SUPABASE_URL + '/storage/v1/object/user-files/' + storagePath.split('/').map(encodeURIComponent).join('/'), { method: 'POST', headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', 'x-upsert': 'false' }, body: file });
      if (!upload.ok) throw new Error('Could not add the Grade Report to Files.');
      const fileType = 'application/vnd.flexus.grade-report+json;score=' + encodeURIComponent(String(result.gradeResult.score)) + ';grade=' + encodeURIComponent(String(result.gradeResult.grade)) + ';graded-at=' + encodeURIComponent(String(result.gradeCompletedAt || session.updated_at)) + ';session-id=' + encodeURIComponent(session.id);
      const row = await authenticatedFetch(SUPABASE_URL + '/rest/v1/files', { method: 'POST', headers: sessionHeaders(), body: JSON.stringify({ name, folder_id: folderId, owner_id: user.id, storage_path: storagePath, size: file.size, type: fileType }) });
      if (!row.ok) throw new Error('The report uploaded, but its Files card could not be created.');
      setNotice('Grade Report added to Files.');
    } catch (e) { setSessionSaveStatus('error'); setError(e instanceof Error ? e.message : 'Could not add this Grade Report to Files.'); }
    setSessionMenuId('');
  };
  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    void refreshSessions().then(rows => {
      if (!active) return;
      setError(''); setCreateError(''); setCreateErrorDetail('');
      const params = new URLSearchParams(window.location.search);
      const draft=readDraft("assistant")
      if(draft && !params.has("session")){
        setChoosing(false);setAssistantTab("create");setSourceText(draft.notes);setSourceName(draft.title)
        setCreatePrompt("Make flashcards from these study notes.")
        return
      }
      const requested = params.get('session') || params.get('sessionId');
      const lastId = requested;
      const last = lastId ? rows.find(item => item.id === lastId) : undefined;
      if (last && !params.get('gradeReportId')) {
        const report=window.location.hash==='#grade-result' && last.result?.gradeResult;
        void openSession(report?{...last,result:{...last.result,assistantTab:'grade'}}:last)
      }
      else if (lastId && !last) { localStorage.removeItem('flexus-last-assistant-session-' + user.id); const clearedUrl = new URL(window.location.href); clearedUrl.searchParams.delete('session'); clearedUrl.searchParams.delete('sessionId'); window.history.replaceState({}, '', clearedUrl.toString()); startNewSession(); }
    }).catch(() => { if (active) setSessionSaveStatus('error'); });
    return () => { active = false; };
  }, [user?.id]);
  useEffect(() => {
    if (!activeSessionId) return;
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('session', activeSessionId);
    nextUrl.searchParams.set('tab', assistantTab);
    window.history.replaceState({}, '', nextUrl.toString());
  }, [activeSessionId, assistantTab]);
  useEffect(() => {
    if (!activeSessionId || !user?.id || sessionLoading || createBusy || busy) return;
    if (skipSessionAutosaveRef.current) { skipSessionAutosaveRef.current = false; return; }
    setSessionSaveStatus('saving');
    const timer = window.setTimeout(async () => {
      try {
        const response = await authenticatedFetch(sessionUrl + '?id=eq.' + encodeURIComponent(activeSessionId) + '&user_id=eq.' + encodeURIComponent(user.id), { method: 'PATCH', headers: sessionHeaders(), body: JSON.stringify(sessionPayload()) });
        if (!response.ok) throw new Error('Could not save this Assistant session.');
        setSessionSaveStatus('saved');
        setSessions(previous => previous.map(item => item.id === activeSessionId ? { ...item, ...sessionPayload(), updated_at: new Date().toISOString() } : item).sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
      } catch { setSessionSaveStatus('error'); }
    }, 650);
    return () => window.clearTimeout(timer);
  }, [activeSessionId, sessionTitle, assistantTab, activeCreationId, sourceName, sourceText, sourceImageDataUrl, annotationContext, sourceFileId, sourceUrl, rubric, gradeResult, clarifications, gradeCompletedAt, reportAssignmentName, chatMessages, createPrompt, generatedInteractiveHtml, generatedInteractiveTitle, creations, useGradeReport, sessionLoading, createBusy, busy]);

  const apiRequest = async (action: string, payload: Record<string, unknown>) => {
    const requestBody = { action, ...payload };
    if (action === 'ask') console.log('Ask AI frontend request:', requestBody);
    const response = await aiFetch('/api/ai-assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
    });
    const responseText = await response.text();
    let data: any = {};
    try {
      data = responseText ? JSON.parse(responseText) : {};
    } catch {
      data = { error: responseText || 'The API returned an empty, non-JSON response.' };
    }
    if (action === 'ask') {
      console.log('Ask AI frontend API response:', { status: response.status, ok: response.ok, body: data });
    }
    if (!response.ok) throw new Error(data?.error || `AI Assistant API returned HTTP ${response.status}.`);
    return data;
  };

  const readExistingFile = async (file: FileRow) => {
    const token = getAccessToken();
    if (!token) throw new Error('Your session expired. Please log in again.');
    const response = await authenticatedFetch(
      SUPABASE_URL + '/storage/v1/object/sign/user-files/' + file.storage_path.split('/').map(encodeURIComponent).join('/'),
      { method: 'POST', headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 600 }) },
    );
    const signed = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(signed?.message || 'Could not access that file.');
    const signedUrl = signed.signedURL?.startsWith('http') ? signed.signedURL : SUPABASE_URL + '/storage/v1' + signed.signedURL;
    const download = await fetch(signedUrl);
    if (!download.ok) throw new Error('Could not download the selected file.');
    const blob = await download.blob();
    return new File([blob], file.name, { type: file.type || blob.type });
  };

  const fetchAnnotationContext = async (fileId: string): Promise<string> => {
    const response = await authenticatedFetch(
      SUPABASE_URL + '/rest/v1/annotations?select=data&file_id=eq.' + encodeURIComponent(fileId) + '&limit=1',
      { headers: { apikey: SUPABASE_ANON_KEY } },
    );
    const rows = await response.json().catch(() => []);
    if (!response.ok) throw new Error('Could not load annotations for this file.');
    const pages = (Array.isArray(rows) ? rows[0]?.data?.pages : null) as Record<string, AnnotationScene> | null;
    if (!pages || typeof pages !== 'object') return '';
    const entries: string[] = [];
    Object.entries(pages)
      .sort(([a], [b]) => Number(a) - Number(b))
      .forEach(([page, scene]) => {
        const elements = Array.isArray(scene?.elements) ? scene.elements : [];
        elements.forEach(element => {
          if (!element || element.isDeleted) return;
          const text = [element.text, element.originalText, element.label, element.customData?.text]
            .find(value => typeof value === 'string' && value.trim());
          if (typeof text === 'string') entries.push('Page ' + page + ': ' + text.trim());
        });
      });
    return entries.length
      ? "The following are the student's annotations on this document:\n" + entries.map(entry => '- ' + entry).join('\n')
      : '';
  };

  const findLaptopFileAnnotations = async (fileName: string): Promise<string> => {
    if (!user?.id) return '';
    const response = await authenticatedFetch(
      SUPABASE_URL + '/rest/v1/files?select=id,name&owner_id=eq.' + encodeURIComponent(user.id) + '&name=ilike.' + encodeURIComponent(fileName) + '&limit=1',
      { headers: { apikey: SUPABASE_ANON_KEY } },
    );
    if (!response.ok) {
      console.warn('Could not check Flexus Files for a matching upload name.');
      return '';
    }
    const rows = await response.json().catch(() => []);
    const match = Array.isArray(rows) ? rows[0] : null;
    return match?.id ? fetchAnnotationContext(String(match.id)) : '';
  };

  const persistCreations = async (nextCreations: AssistantCreation[], preferredId=activeCreationId) => {
    setCreations(nextCreations);
    const latest = nextCreations.find(item => item.id === preferredId) || nextCreations.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    setActiveCreationId(latest?.id || '');
    try {
      if (!user?.id) throw new Error('No signed-in user is available for session history.');
      if (!activeSessionId) {
        await createAssistantSession(gradeResult && rubric ? 'grade' : 'create', sessionTitle || sourceName || 'Study session', { creations: nextCreations, result: { activeCreationId: latest?.id || '' } });
        return true;
      }
      const current = sessionPayload();
      const payload = { ...current, result: { ...(current.result as Record<string, unknown>), activeCreationId: latest?.id || '' }, creations: nextCreations };
      const response = await authenticatedFetch(sessionUrl + '?id=eq.' + encodeURIComponent(activeSessionId) + '&user_id=eq.' + encodeURIComponent(user.id), { method: 'PATCH', headers: sessionHeaders(), body: JSON.stringify(payload) });
      if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error('HTTP ' + response.status + (body ? ': ' + body.slice(0, 180) : ''));
      }
      const updatedAt = new Date().toISOString();
      setSessions(previous => previous.map(item => item.id === activeSessionId ? { ...item, ...payload, updated_at: updatedAt } : item).sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
      setSessionSaveStatus('saved');
    } catch (historyError) {
      const failure = historyError as Error & { statusCode?: number; responseBody?: string; supabaseError?: unknown };
      console.error('[Flexus] Could not save generated material to Assistant history', { statusCode: failure.statusCode ?? null, responseBody: failure.responseBody ?? null, supabaseError: failure.supabaseError ?? null, validationReason: failure.message || 'Assistant history persistence failed.', cause: historyError });
      setSessionSaveStatus('error');
      setNotice('Could not save to history. Your generated material is still available here.');
      return false;
    }
    return true;
  };
  const selectCreation = (creation: AssistantCreation) => {
    setRevision("");
    setCreateError(''); setCreateErrorDetail(''); setActiveCreationId(creation.id);
    setFlashcardIndex(0); setFlashcardFlipped(false); setQuizAnswers({});
    setGeneratedInteractiveHtml(creation.type === 'interactive' ? sanitizeSavedInteractiveHtml(String(creation.content || '')) : '');
    setGeneratedInteractiveTitle(creation.type === 'interactive' ? creation.title : '');
    setShowInteractiveCode(false);
  };
  const renameCreation = async (creation: AssistantCreation) => {
    const nextTitle = window.prompt('Rename creation', creation.title)?.trim();
    if (!nextTitle || nextTitle === creation.title) return;
    await persistCreations(creations.map(item => item.id === creation.id ? { ...item, title: nextTitle } : item));
  };
  const deleteCreation = async (creation: AssistantCreation) => {
    if (!window.confirm('Delete this saved creation from the session?')) return;
    await persistCreations(creations.filter(item => item.id !== creation.id));
    if (creation.type === 'interactive') { setGeneratedInteractiveHtml(''); setGeneratedInteractiveTitle(''); }
  };
  const saveCreation = async (creation: AssistantCreation) => {
    const saved = await persistCreations([...creations, creation],creation.id);
    setRevision('');
    setGradeReply('');
    requestAnimationFrame(()=>window.document.getElementById('assistant-results')?.scrollIntoView({block:'start'}));
    return saved;
  };
  const revise = async (creation:AssistantCreation, change:string) => {
    if (!change.trim() || createBusy) return;
    setCreateBusy(true); setCreateProgress('Reading the current version…'); setCreateError(''); setCreateErrorDetail('');
    try {
      let original = creation.content;
      const id=original?.documentId||original?.document_id;
      if(creation.type==='document' && id){
        const response=await authenticatedFetch(SUPABASE_URL+'/rest/v1/documents?select=content&id=eq.'+encodeURIComponent(id),{headers:{apikey:SUPABASE_ANON_KEY}});
        const rows=await response.json();
        if(!response.ok||!rows?.[0]?.content)throw Error('Could not load the original document from Files.');
        original=flattenDocument(rows[0].content);
      }
      const edit=revisionRequest(creation.type,original,change);
      await createStudyMaterial(edit.instruction,{type:creation.type,source:edit.source});
    }catch(e){
      setCreateError(e instanceof Error?e.message:'Could not load the original material.');
    }finally{setCreateBusy(false);setCreateProgress('')}
  };
  const beginNewCreation = () => { setRevision(""); setActiveCreationId(''); setCreatePrompt(''); setGeneratedInteractiveHtml(''); setGeneratedInteractiveTitle(''); setCreateError(''); setCreateErrorDetail(''); setCreateProgress(''); };
  const activeCreation = creations.find(item => item.id === activeCreationId) || null;
  const repairCreationType = (creation: AssistantCreation, type: AssistantCreation['type'], content: any) => {
    if (creation.type === type) return;
    void persistCreations(creations.map(item => item.id === creation.id ? { ...item, type, content } : item));
  };
  // Keep the selected card or quiz answer in place while the edit field changes.
  const preview = useMemo(() => activeCreation ? (
    <SavedCreationPreview key={activeCreation.id} creation={activeCreation}
      onRepairType={(type, content) => repairCreationType(activeCreation, type, content)} />
  ) : null, [activeCreation,activeSessionId,creations]);

  const openCreation = (creation: AssistantCreation) => {
    const content = creation.content && typeof creation.content === 'object' ? creation.content : {};
    if (content.documentId || content.document_id) window.location.assign('/document/' + encodeURIComponent(String(content.documentId || content.document_id)));
    else if (content.kitId || content.studyKitId || content.kit_id) window.location.assign('/files');
    else if (content.fileId || content.file_id) window.location.assign('/files?fileId=' + encodeURIComponent(String(content.fileId || content.file_id)));
    else window.location.assign('/files');
  };

  const contentWithAnnotations = () => {
    if (!annotationContext) return sourceText;
    const prefix = annotationContext + '\n\nFile content:\n';
    return prefix + sourceText.slice(0, Math.max(0, 24000 - prefix.length));
  };

  const loadLibrary = async () => {
    if (!user) return;
    setLoadingLibrary(true);
    setError('');
    try {
      const [filesResponse, docsResponse] = await Promise.all([
        authenticatedFetch(SUPABASE_URL + '/rest/v1/files?select=id,name,storage_path,size,type,created_at&owner_id=eq.' + encodeURIComponent(user.id) + '&order=created_at.desc', { headers: { apikey: SUPABASE_ANON_KEY } }),
        authenticatedFetch(SUPABASE_URL + '/rest/v1/documents?select=id,title,content,updated_at&owner_id=eq.' + encodeURIComponent(user.id) + '&order=updated_at.desc', { headers: { apikey: SUPABASE_ANON_KEY } }),
      ]);
      const files = await filesResponse.json().catch(() => []);
      const docs = await docsResponse.json().catch(() => []);
      if (!filesResponse.ok || !docsResponse.ok) throw new Error('Could not load your Flexus files.');
      const fileItems: LibraryItem[] = (Array.isArray(files) ? files : [])
        .filter((file: FileRow) => /\.(pdf|docx|pptx|xlsx|txt|md|json|csv|png|jpe?g)$/i.test(file.name))
        .map((file: FileRow) => ({ id: file.id, name: file.name, kind: 'file', file }));
      const documentItems: LibraryItem[] = (Array.isArray(docs) ? docs : [])
        .map((document: DocumentRow) => ({ id: document.id, name: document.title, kind: 'document', document }));
      setLibraryItems([...documentItems, ...fileItems]);
      setLibraryOpen(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your Flexus files.');
    } finally {
      setLoadingLibrary(false);
    }
  };

  const chooseLibraryItem = async (item: LibraryItem) => {
    setBusy(true);
    setError('');
    setNotice('');
    setAnnotationContext('');
    try {
      const selectedFile = item.document ? null : await readExistingFile(item.file!);
      const image = selectedFile && /\.(png|jpe?g)$/i.test(selectedFile.name) ? await imageDataUrl(selectedFile) : '';
      const text = item.document ? flattenDocument(item.document.content) : image ? '[Image attachment: ' + item.name + ']' : await extractFileText(selectedFile!);
      const annotations = item.file ? await fetchAnnotationContext(item.file.id) : '';
      setAnnotationContext(annotations);
      if (!text.trim() && !image) throw new Error('This file does not contain readable text.');
      setSourceText(text.slice(0, 24000));
      setSourceImageDataUrl(image);
      setSourceName(item.name);
      setSourceFileId(item.file?.id || '');
      setSourceUrl(item.file ? '/files?fileId=' + encodeURIComponent(item.file.id) : item.document ? '/document/' + item.document.id : '');
      setReportAssignmentName('');
      setRubric(null);
      setGradeResult(null);setGradeReply('');setClarifications([]);
      setGradeCompletedAt('');
      setLibraryOpen(false);
      setNotice('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read that file.');
    } finally {
      setBusy(false);
    }
  };

  const chooseUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    setNotice('');
    setAnnotationContext('');
    setSourceImageDataUrl('');
    try {
      if (/\.mp4$/i.test(file.name) || file.type.startsWith('video/')) throw new Error('MP4 files can be previewed in Files, but cannot be uploaded for grading.');
      const image = /\.(png|jpe?g)$/i.test(file.name) || file.type.startsWith('image/') ? await imageDataUrl(file) : '';
      const text = image ? '[Image attachment: ' + file.name + ']' : await extractFileText(file);
      if (!text.trim() && !image) throw new Error('No readable text was found in this file.');
      setSourceText(text.slice(0, 24000));
      setSourceImageDataUrl(image);
      setSourceName(file.name);
      setSourceFileId('');
      setSourceUrl('');
      setReportAssignmentName('');
      setAnnotationContext(await findLaptopFileAnnotations(file.name));
      setRubric(null);
      setGradeResult(null);setGradeReply('');setClarifications([]);
      setGradeCompletedAt('');
      setNotice('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read this file.');
    } finally {
      setBusy(false);
    }
  };

  const generateRubric = async () => {
    if ((!sourceText.trim() && !sourceImageDataUrl) || !user) return;
    setBusy(true);
    setError('');
    setNotice('');
    setGradeResult(null);setGradeReply('');setClarifications([]);
    try {
      const data = await apiRequest('rubric', {
        content: sourceImageDataUrl ? '[Image attachment: ' + sourceName + ']' : contentWithAnnotations(),
        ...(sourceImageDataUrl ? { imageDataUrl: sourceImageDataUrl } : {}),
        fileName: sourceName,
        profile: { age: user.age ?? null, grade: user.grade || 'Not provided' },
      });
      const nextRubric = data.rubric as Rubric;
      setRubric(nextRubric);
      await createAssistantSession('grade', sourceName + ' - ' + new Date().toLocaleDateString(), { rubric: nextRubric, file_name: sourceName, result: { gradeResult: null, gradeCompletedAt: '', sourceText, sourceImageDataUrl, annotationContext, sourceFileId, sourceUrl, reportAssignmentName: '' }, chat_messages: [] });
      setNotice('Rubric ready. Review it, then select Grade This when you are ready.');
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate a rubric.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const gradeThis = async (clarification="") => {
    if (!rubric || (!sourceText.trim() && !sourceImageDataUrl)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const notes=clarification?[...clarifications,clarification].slice(-5):clarifications;
      const data = await apiRequest('grade', { clarifications:notes, previousFeedback:clarification?gradeResult?.summary:undefined, content: sourceImageDataUrl ? '[Image attachment: ' + sourceName + ']' : contentWithAnnotations(), ...(sourceImageDataUrl ? { imageDataUrl: sourceImageDataUrl } : {}), fileName: sourceName, rubric, profile: { age: user?.age ?? null, grade: user?.grade || 'Not provided' } });
      if (!Number.isFinite(data?.result?.score) || !Array.isArray(data.result.categories)) throw Error('Could not read this grade. Please try again.');
      const gradedAt = new Date().toISOString();
      setGradeResult(data.result as GradeResult);
      setClarifications(notes);
      setGradeReply('');
      setGradeCompletedAt(gradedAt);
      if (clarification && !activeSessionId) {
        await createAssistantSession('grade',sourceName || 'Rechecked assignment',{result:{gradeResult:data.result,clarifications:notes,gradeCompletedAt:gradedAt}});
      }
      requestAnimationFrame(()=>window.document.getElementById('grade-result')?.scrollIntoView({block:'start'}));
      setNotice(clarification?'Rechecked the original assignment against the rubric. Previous score: '+gradeResult?.score+'%.':'Grading is complete. Review the score and feedback below.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not grade this file.');
    } finally {
      setBusy(false);
    }
  };

  const saveGeneratedDocument = async (payload: any, instruction: string) => {
    if (!payload?.document || payload.document.type !== 'doc') throw new Error('Generation failed. Please try again.');
    setCreateProgress('Saving your document…');
    const title = String(payload.title || instruction || 'Study Material').slice(0, 120);
    const documentContent = { ...payload.document, attrs: { ...(payload.document.attrs || {}), sourceFileId: sourceFileId || null, sourceFileName: sourceName || null, sourceUrl: sourceUrl || null } };
    const rootResponse = await authenticatedFetch(SUPABASE_URL + '/rest/v1/folders?select=id&owner_id=eq.' + encodeURIComponent(user!.id) + '&parent_folder_id=is.null&name=eq.My%20Files&limit=1', { headers: { apikey: SUPABASE_ANON_KEY } });
    let roots = await rootResponse.json().catch(() => []);
    if (!rootResponse.ok) throw new Error('Generation failed. Please try again.');
    let folderId = roots?.[0]?.id;
    if (!folderId) {
      const createRoot = await authenticatedFetch(SUPABASE_URL + '/rest/v1/folders?select=id', { method: 'POST', headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: JSON.stringify({ name: 'My Files', owner_id: user!.id, parent_folder_id: null }) });
      roots = await createRoot.json().catch(() => []);
      if (!createRoot.ok || !roots?.[0]?.id) throw new Error('Generation failed. Please try again.');
      folderId = roots[0].id;
    }
    const created = await authenticatedFetch(SUPABASE_URL + '/rest/v1/documents?select=id', { method: 'POST', headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: JSON.stringify({ title, content: documentContent, owner_id: user!.id, folder_id: folderId }) });
    const rows = await created.json().catch(() => []);
    if (!created.ok || !rows?.[0]?.id) throw new Error('Generation failed. Please try again.');
    const creation: AssistantCreation = { id: crypto.randomUUID(), type: 'document', title, content: { documentId: rows[0].id }, created_at: new Date().toISOString() };
    const historySaved = await saveCreation(creation);
    setNotice(historySaved ? 'Study document saved in Files and Assistant history.' : 'Could not save to history. Your generated document is still available in Files.');
    setCreateProgress('');
  };

  const createStudyMaterial = async (promptOverride?: string, edit?:{type:AssistantCreation["type"];source:string}) => {
    const instruction = (promptOverride ?? createPrompt).trim();
    const material = sourceText.trim();
    if (!instruction && !material && !sourceImageDataUrl) { setCreateError('Describe what you want to create or attach a source file.'); return; }
    if (!user?.id) { setCreateError('Please sign in before creating study material.'); return; }
    const generationProfile = {
      age: Number.isInteger(Number(user.age)) && Number(user.age) > 0 ? Number(user.age) : 13,
      grade: String(user.grade || '').trim() || 'Middle school',
    };
    const gradeContext = (assistantTab==="grade"||useGradeReport) && gradeResult ? { rubric, score: gradeResult.score, grade: gradeResult.grade, summary: gradeResult.summary, categories: gradeResult.categories, strengths: gradeResult.strengths, nextSteps: gradeResult.nextSteps, targetedHints: gradeResult.targetedHints || [], weakCategories: (gradeResult.categories||[]).filter(category => { const ratio = category.maxScore > 0 ? category.score / category.maxScore : 1; return ratio < 0.6 || /fail|needs improvement|below expectations/i.test(String(category.status || '')); }).map(category => category.name) } : null;
    const gradePromptContext = gradeContext ? '\n\nGRADE REPORT CONTEXT (use this to target learning):\n' + JSON.stringify(gradeContext).slice(0, 14000) + '\nFocus on the student\'s mistakes and weak categories, use feedback and hints to address specific gaps, and calibrate tone and difficulty to the student\'s age and school grade.' : '';
    const requestText = [edit ? "ORIGINAL TO REVISE:\n"+edit.source : "",material ? "SOURCE MATERIAL:\n"+contentWithAnnotations() : "",gradePromptContext,gradeContext && clarifications.length ? "Clarifications from the student: "+JSON.stringify(clarifications):""].filter(Boolean).join("\n\n");
    const combined = requestText.slice(0, 48000);
    const lower = instruction.toLowerCase();
    const explicitKind = /\b(flash ?cards?|study cards?)\b/.test(lower) ? 'flashcards' : /\b(quiz(?:zes)?|practice tests?|multiple[- ]choice)\b/.test(lower) ? 'quiz' : /\b(study plans?|review plans?|revision plans?|\d+\s*[- ]?day plans?)\b/.test(lower) ? 'studyPlan' : null;
    const interactiveRequest = /\b(interactive|game|simulator|simulation|calculator|drag[- ]and[- ]drop|clickable)\b/.test(lower);
    const kind = edit ? (edit.type==='plan'?'studyPlan':edit.type) : explicitKind || (interactiveRequest ? 'interactive' : 'document');
    setCreateBusy(true); setCreateProgress('Preparing your study material…'); setCreateError(''); setCreateErrorDetail(''); setNotice('');
    try {
      if (kind === 'interactive') {
        setCreateProgress('Building your interactive activity…');
        const response = await aiFetch('/api/generate-material', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ materialType:kind, instruction, source: combined, sourceName, sourceFileId, sourceUrl, imageDataUrl: sourceImageDataUrl || undefined, profile: generationProfile, gradeReport: gradeContext }) });
        const responseBody = await response.text().catch(() => '');
        let payload: any = null;
        try { payload = responseBody ? JSON.parse(responseBody) : null; } catch { payload = null; }
        if (!response.ok) throw Object.assign(new Error(response.status === 429 ? payload?.error || 'AI is busy.' : 'Generation failed. Please try again.'), { statusCode: response.status, responseBody, finishReason: payload?.finishReason || payload?.finish_reason || payload?.choices?.[0]?.finish_reason, validationReason: payload?.validationReason || payload?.error || 'Generation endpoint returned an unsuccessful response.' });
        if (payload?.document?.type === 'doc') {
          await saveGeneratedDocument(payload, instruction);
          return;
        }
        const html = typeof payload?.html === 'string' ? payload.html : '';
        const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
        if (!bodyMatch || !bodyMatch[1].trim()) throw new Error('Generation failed. Please try again.');
        const interactiveTitle = String(payload.title || instruction || 'Interactive Study Material').slice(0, 120);
        setInteractiveRuntimeFailed(false);
        const safeHtml = sanitizeSavedInteractiveHtml(html);
        if (new TextEncoder().encode(safeHtml).byteLength > 200 * 1024) throw new Error('This interactive activity is too large to save in the session. Try a simpler activity.');
        const creation: AssistantCreation = { id: crypto.randomUUID(), type: 'interactive', title: interactiveTitle, content: safeHtml, created_at: new Date().toISOString() };
        setGeneratedInteractiveHtml(safeHtml); setGeneratedInteractiveTitle(interactiveTitle);
        await saveCreation(creation);
        setShowInteractiveCode(false);
        setCreateProgress('');
        return;
      }
      if (kind !== 'document') {
        const materialType = kind === 'flashcards' ? 'flashcards' : kind === 'quiz' ? 'quiz' : 'studyPlan';
        setCreateProgress(kind === 'flashcards' ? 'Creating flashcards…' : kind === 'quiz' ? 'Creating your quiz…' : 'Creating your study plan…');
        const response = await aiFetch('/api/generate-material', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            instruction, materialType, source: combined, sourceName, sourceFileId, sourceUrl,
            imageDataUrl: sourceImageDataUrl || undefined,
            profile: generationProfile,
            gradeReport: gradeContext,
          }),
        });
        const responseBody = await response.text().catch(() => '');
        let payload: any = null;
        try { payload = responseBody ? JSON.parse(responseBody) : null; } catch { payload = null; }
        const title = String(payload?.title || instruction || sourceName || 'Study Material').slice(0, 120);
        if (!response.ok || payload?.materialType !== materialType) throw Object.assign(new Error(response.status === 429 ? payload?.error || 'AI is busy.' : 'Generation failed. Please try again.'), { statusCode: response.status, responseBody, finishReason: payload?.finishReason || payload?.finish_reason || payload?.choices?.[0]?.finish_reason, validationReason: payload?.validationReason || payload?.error || 'The generated material type did not match the requested type.' });

        const generatedType = materialType as 'flashcards' | 'quiz' | 'studyPlan';
        const cards = materialType === 'flashcards' && Array.isArray(payload.flashcards)
          ? payload.flashcards.filter((card: any) => typeof card?.front === 'string' && card.front.trim() && typeof card?.back === 'string' && card.back.trim()).map((card: any, index: number) => ({ id: 'flashcard-' + index, chapterId: '', front: card.front.trim(), back: card.back.trim(), hint: null }))
          : [];
        const questions = materialType === 'quiz' && Array.isArray(payload.questions)
          ? payload.questions.filter((question: any) => typeof question?.prompt === 'string' && question.prompt.trim() && Array.isArray(question.options) && question.options.length === 4 && Number.isInteger(question.answer) && question.answer >= 0 && question.answer < 4 && typeof question.explanation === 'string' && question.explanation.trim()).map((question: any, index: number) => ({ ...question, id: 'question-' + index, chapterId: '' }))
          : [];
        const reviewPlan = materialType === 'studyPlan' && Array.isArray(payload.reviewPlan)
          ? payload.reviewPlan.filter((day: any, index: number) => Number(day?.day) === index + 1 && typeof day?.focus === 'string' && day.focus.trim() && Array.isArray(day.tasks) && day.tasks.length >= 2).map((day: any) => ({ ...day, day: Number(day.day), minutes: Number(day.minutes) || 20 }))
          : [];
        if (materialType === 'flashcards' && cards.length !== payload.flashcards?.length) throw Object.assign(new Error('Generation failed. Please try again.'), { statusCode: response.status, responseBody, validationReason: 'Flashcard data failed validation: one or more cards are missing a non-empty front or back.' });
        if (materialType === 'quiz' && questions.length !== payload.questions?.length) throw Object.assign(new Error('Generation failed. Please try again.'), { statusCode: response.status, responseBody, validationReason: 'Quiz question data failed validation.' });
        if (materialType === 'studyPlan' && reviewPlan.length !== payload.reviewPlan?.length) throw Object.assign(new Error('Generation failed. Please try again.'), { statusCode: response.status, responseBody, validationReason: 'Study plan data failed validation.' });

        const kit: StoredKit & { generatedType: 'flashcards' | 'quiz' | 'studyPlan' } = {
          id: crypto.randomUUID(), title,
          courseLabel: materialType === 'flashcards' ? 'Flashcards' : materialType === 'quiz' ? 'Quiz' : 'Study Plan',
          overview: '', chapters: [], reviewPlan, questions, flashcards: cards,
          materials: sourceName || material ? [{ name: sourceName || 'Source material', kind: 'notes', text: combined }] : [],
          createdAt: new Date().toISOString(), generatedType,
        };
        const raw = localStorage.getItem('lecture-study-kits');
        const existing = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(existing)) throw new Error('Generation failed. Please try again.');
        localStorage.setItem('lecture-study-kits', JSON.stringify([kit, ...existing.filter((item: any) => item?.id !== kit.id)]));
        let historySaveFailed = false;
        try {
          await saveKit(kit);
        } catch (historyError) {
          historySaveFailed = true;
          const failure = historyError as any;
          console.error('[Flexus] Could not save generated material to Files/history', { statusCode: failure?.status ?? failure?.statusCode ?? null, responseBody: failure?.responseBody ?? null, supabaseError: failure?.code || failure?.message ? { code: failure.code, message: failure.message, details: failure.details, hint: failure.hint } : null, validationReason: failure?.message || 'Files persistence failed.', cause: historyError });
          setNotice('Could not save to history. Your generated material is still available here.');
        }
        const savedContent = materialType === 'flashcards' ? { kitId: kit.id, flashcards: cards } : materialType === 'quiz' ? { kitId: kit.id, questions } : { kitId: kit.id, reviewPlan };
        const creation: AssistantCreation = { id: crypto.randomUUID(), type: materialType === 'studyPlan' ? 'plan' : materialType, title, content: savedContent, created_at: new Date().toISOString() };
        const sessionSaved = await saveCreation(creation);
        if (!historySaveFailed && sessionSaved) setNotice(materialType === 'flashcards' ? 'Flashcards generated and saved in Files and Assistant history.' : materialType === 'quiz' ? 'Quiz generated and saved in Files and Assistant history.' : 'Study plan generated and saved in Files and Assistant history.');
        return;
      }
      setCreateProgress('Writing and checking your document…');
      const response = await aiFetch('/api/generate-material', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ materialType:kind, instruction: instruction || 'Create a clear study guide from the supplied source material.', source: combined, sourceName, sourceFileId, sourceUrl, imageDataUrl: sourceImageDataUrl || undefined, profile: generationProfile, gradeReport: gradeContext }) });
      const responseBody = await response.text().catch(() => '');
        let payload: any = null;
        try { payload = responseBody ? JSON.parse(responseBody) : null; } catch { payload = null; }
      if (!response.ok) throw Object.assign(new Error(response.status === 429 ? payload?.error || 'AI is busy.' : 'Generation failed. Please try again.'), { statusCode: response.status, responseBody, validationReason: payload?.validationReason || payload?.error || 'Generation endpoint returned an unsuccessful response.' });
      await saveGeneratedDocument(payload, instruction);
    } catch (generationError) { const failure = generationError as Error & { statusCode?: number; finishReason?: string; validationReason?: string }; const detail = failure.validationReason || failure.message || 'Unknown generation error'; console.error('[Flexus] Study material generation failed', { statusCode: failure.statusCode ?? null, responseBody: (failure as any).responseBody ?? null, supabaseError: (failure as any).supabaseError ?? null, groqFinishReason: failure.finishReason ?? null, validationReason: failure.validationReason ?? detail, cause: generationError }); setCreateError(failure.statusCode===429?failure.message:'Generation failed. Please try again.'); setCreateErrorDetail(detail.slice(0, 240)); setCreateProgress(''); }
    finally { setCreateBusy(false); }
  };
  const saveInteractiveMaterial = async () => {
    if (!user?.id || !generatedInteractiveHtml) return;
    setInteractiveSaving(true);
    setCreateError('');
    try {
      const rootResponse = await authenticatedFetch(SUPABASE_URL + '/rest/v1/folders?select=id&owner_id=eq.' + encodeURIComponent(user.id) + '&parent_folder_id=is.null&name=eq.My%20Files&limit=1', { headers: { apikey: SUPABASE_ANON_KEY } });
      let roots = await rootResponse.json().catch(() => []);
      if (!rootResponse.ok) throw new Error('Generation failed. Please try again.');
      let folderId = roots?.[0]?.id;
      if (!folderId) {
        const createRoot = await authenticatedFetch(SUPABASE_URL + '/rest/v1/folders?select=id', { method: 'POST', headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: JSON.stringify({ name: 'My Files', owner_id: user.id, parent_folder_id: null }) });
        roots = await createRoot.json().catch(() => []);
        if (!createRoot.ok || !roots?.[0]?.id) throw new Error('Generation failed. Please try again.');
        folderId = roots[0].id;
      }

      const safeTitle = generatedInteractiveTitle.replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 72) || 'interactive-study-material';
      const fileName = safeTitle.toLowerCase().endsWith('.html') ? safeTitle : safeTitle + '.html';
      const storagePath = user.id + '/' + folderId + '/' + Date.now() + '-' + fileName;
      const fileType = 'application/vnd.flexus.interactive-html';
      const storageResponse = await authenticatedFetch(SUPABASE_URL + '/storage/v1/object/user-files/' + storagePath.split('/').map(encodeURIComponent).join('/'), {
        method: 'POST',
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + getAccessToken(), 'Content-Type': fileType, 'x-upsert': 'false' },
        body: new Blob([generatedInteractiveHtml], { type: fileType }),
      });
      if (!storageResponse.ok) throw new Error('Generation failed. Please try again.');
      const created = await authenticatedFetch(SUPABASE_URL + '/rest/v1/files?select=id', {
        method: 'POST',
        headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({ name: fileName, folder_id: folderId, owner_id: user.id, storage_path: storagePath, size: new Blob([generatedInteractiveHtml]).size, type: fileType }),
      });
      const rows = await created.json().catch(() => []);
      if (!created.ok || !rows?.[0]?.id) {
        await authenticatedFetch(SUPABASE_URL + '/storage/v1/object/user-files/' + storagePath.split('/').map(encodeURIComponent).join('/'), { method: 'DELETE', headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + getAccessToken() } }).catch(() => null);
        throw new Error('Generation failed. Please try again.');
      }
      setNotice('Interactive material saved to Files.');
    } catch {
      setCreateError('Generation failed. Please try again.');
    } finally {
      setInteractiveSaving(false);
    }
  };

  const intent=workspaceIntent(chatInput)
  const [reviewRequest,setReviewRequest]=useState(false)
  const sendMessage = async (event: FormEvent) => {
    event.preventDefault();
    const question = chatInput.trim();
    if (!question || chatBusy || busy) return;
    if(intent&&!reviewRequest){setReviewRequest(true);return}
    const history = [...chatMessages, { role: 'user' as const, content: question }];
    setChatMessages(history);
    setChatInput('');
    setChatBusy(true);
    setError('');

    try {
      const fileContext = sourceName
        ? '\n\nUse this loaded file and any saved Grade Report as context.\nFile: ' + sourceName + '\n\nFile content and saved annotations:\n' + (sourceImageDataUrl ? '[Image attachment: ' + sourceName + '. This chat endpoint receives text only, not image pixels. Do not claim to see the image; ask the user to describe its contents.]' : contentWithAnnotations()).slice(0, 4500)
        : '';
      const gradeContext = gradeResult
        ? '\n\nCurrent grade result: ' + JSON.stringify({ score: gradeResult.score, grade: gradeResult.grade, summary: gradeResult.summary, categories: gradeResult.categories, targetedHints: gradeResult.targetedHints || [] }).slice(0, 3000)
        : '';
      const requestMessages = [...history.slice(-12, -1), { role: 'user' as const, content: question + fileContext + gradeContext }].slice(-12);
      const data = await apiRequest('ask', {
        messages: requestMessages,
        profile: { age: user?.age ?? null, grade: user?.grade || 'Not provided' },
      });
      const answer = String(data.answer || 'I can only help with study related questions.');
      const displayAnswer = /^I can only help with study-?related questions\.$/i.test(answer.trim())
        ? 'I can only help with study related questions.'
        : answer;
      setChatMessages(current => [...current, { role: 'assistant', content: displayAnswer }]);
    } catch (e) {
      const errorMessage = e instanceof Error ? e.message : String(e);
      setChatMessages(current => [...current, { role: 'assistant', content: 'I could not answer that question: ' + (errorMessage || 'Unknown error.') }]);
    } finally {
      setChatBusy(false);
    }
  };

  useEffect(() => {
    const reportId = new URLSearchParams(window.location.search).get('gradeReportId');
    if (!reportId || !user?.id) return;
    let active = true;
    const loadSavedGradeReport = async () => {
      setBusy(true);
      setError('');
      try {
        const rowResponse = await authenticatedFetch(
          SUPABASE_URL + '/rest/v1/files?select=id,name,storage_path,owner_id&type=like.' + encodeURIComponent('application/vnd.flexus.grade-report+json%') + '&id=eq.' + encodeURIComponent(reportId) + '&owner_id=eq.' + encodeURIComponent(user.id) + '&limit=1',
          { headers: { apikey: SUPABASE_ANON_KEY } },
        );
        const rows = await rowResponse.json().catch(() => []);
        if (!rowResponse.ok || !rows?.[0]) throw new Error('Could not find this Grade Report in your Files.');
        const file = rows[0] as FileRow;
        const linkedSessionId = new URLSearchParams(window.location.search).get('sessionId');
        if (linkedSessionId) {
          const sessionResponse = await authenticatedFetch(sessionUrl + '?select=*&id=eq.' + encodeURIComponent(linkedSessionId) + '&user_id=eq.' + encodeURIComponent(user.id) + '&limit=1', { headers: { apikey: SUPABASE_ANON_KEY } });
          const sessionRows = await sessionResponse.json().catch(() => []);
          if (!sessionResponse.ok || !sessionRows?.[0]) throw new Error('Could not find the linked Assistant session.');
          if (active) await openSession(sessionRows[0] as AssistantSession);
          return;
        }
        const signedResponse = await authenticatedFetch(
          SUPABASE_URL + '/storage/v1/object/sign/user-files/' + file.storage_path.split('/').map(encodeURIComponent).join('/'),
          { method: 'POST', headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 600 }) },
        );
        const signed = await signedResponse.json().catch(() => ({}));
        if (!signedResponse.ok) throw new Error(signed?.message || 'Could not open this Grade Report.');
        const signedUrl = signed.signedURL?.startsWith('http') ? signed.signedURL : SUPABASE_URL + '/storage/v1' + signed.signedURL;
        const download = await fetch(signedUrl);
        if (!download.ok) throw new Error('Could not download this Grade Report.');
        const report = await download.json();
        if (!active) return;
        if (report?.type !== 'grade-report' || !report.rubric || !report.grade) throw new Error('This file does not contain a valid Grade Report.');
        setReportAssignmentName(String(report.assignmentName || file.name.replace(/ - Grade Report\\.json$/i, '')));
        setSourceName(String(report.sourceFileName || ''));
        setSourceFileId(String(report.sourceFileId || ''));
        setSourceUrl(String(report.sourceUrl || (report.sourceFileId ? '/files?fileId=' + encodeURIComponent(String(report.sourceFileId)) : '')));
        setSourceText(String(report.sourceFileContent || ''));
        setAnnotationContext(String(report.annotations || ''));
        setRubric(report.rubric as Rubric);
        setGradeResult(report.grade as GradeResult);
        setGradeCompletedAt(String(report.gradedAt || ''));
        setChatMessages([{ role: 'assistant', content: 'This saved Grade Report is loaded with its original assignment, rubric, and result. You can ask follow-up study questions about the assignment below.' }]);
        setNotice('Grade Report loaded from Files. No regrading is needed.');
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load this Grade Report.');
      } finally {
        if (active) setBusy(false);
      }
    };
    void loadSavedGradeReport();
    return () => { active = false; };
  }, [user?.id]);

  const failingCategoryCount = gradeResult?.categories.filter(category => {
    const status = String(category.status || '').toLowerCase();
    const ratio = category.maxScore > 0 ? category.score / category.maxScore : 1;
    return ratio < 0.6 || /fail|needs improvement|below expectations/.test(status);
  }).length || 0;
  useEffect(()=>{
    if(!gradeResult||assistantTab!=='grade'||window.location.hash!=='#grade-result')return;
    const frame=requestAnimationFrame(()=>document.getElementById('grade-result')?.scrollIntoView({block:'start'}));
    return ()=>cancelAnimationFrame(frame)
  },[gradeResult,assistantTab]);
  const shouldEmphasizeHints = Boolean(gradeResult && (gradeResult.score < 60 || failingCategoryCount > 1));

  return (
    <main ref={assistantPageRef} className={`workspace-main mx-auto flex min-h-dvh w-full max-w-7xl flex-col px-4 py-5 md:px-8 ${isFullscreen ? 'fixed inset-0 z-[100] h-dvh max-w-none overflow-y-auto bg-background' : ''}`}>
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Flexus workspace</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">AI Assistant</h1>
          <p className="mt-1 text-sm text-muted-foreground">Create study materials or get feedback on your work.</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={() => setAskPanelOpen(open => !open)} aria-expanded={askPanelOpen} className="focus-ring inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium hover:bg-secondary">
            <MessageCircle size={16} /> {askPanelOpen ? 'Close Ask AI' : 'Ask AI'}
          </button>
          <button type="button" onClick={() => void toggleFullscreen()} aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} className="focus-ring inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-secondary">
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </header>
      {(!user?.age || !user?.grade) && <div className="mb-4 rounded-lg border border-border bg-secondary/40 px-4 py-3 text-sm text-muted-foreground">Set your age and grade in Settings so rubrics and feedback can be calibrated to your level.{' '}<Link href="/settings" className="font-medium text-foreground underline underline-offset-4 hover:opacity-80">Go to Settings</Link></div>}

      <div className={`grid flex-1 items-start gap-5 ${askPanelOpen ? 'lg:grid-cols-[250px_minmax(0,1fr)_minmax(300px,360px)]' : 'lg:grid-cols-[250px_minmax(0,1fr)]'}`}>
        <aside className="order-last max-h-72 lg:order-first lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:min-h-[320px] overflow-y-auto rounded-xl border border-border bg-card p-3">
          <button disabled={busy||createBusy||chatBusy} type="button" onClick={startNewSession} className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground"><Plus size={15}/> New session</button>
          <div className="mt-4 flex items-center justify-between px-1"><h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">History</h2><span className="text-[10px] text-muted-foreground">{sessions.length}</span></div>
          <div className="mt-2 space-y-1">{sessions.map(session => <div key={session.id} className={`relative rounded-lg ${activeSessionId === session.id ? 'bg-secondary' : 'hover:bg-secondary/70'}`}>
            <button disabled={busy||createBusy||chatBusy} type="button" onClick={() => void openSession(session)} className="w-full min-w-0 px-3 py-2.5 pr-9 text-left"><span className="block truncate text-xs font-medium">{session.title}</span><span className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground"><span className="rounded border border-border px-1.5 py-0.5">{session.rubric && session.result?.gradeResult && (session.creations?.length || session.result?.createdDocumentId || session.result?.createdKitId || session.result?.generatedInteractiveHtml) ? 'Grade + Create' : session.type === 'grade' ? 'Grade' : 'Create'}</span>{session.type === 'grade' && typeof session.result?.gradeResult?.score === 'number' ? <span>{session.result.gradeResult.score}%</span> : null}<span>{new Date(session.updated_at).toLocaleDateString()}</span></span></button>
            <button disabled={busy||createBusy||chatBusy} type="button" onClick={() => setSessionMenuId(sessionMenuId === session.id ? '' : session.id)} aria-label="Session options" className="absolute right-1 top-2 rounded-md p-1.5 text-muted-foreground hover:bg-background"><MoreHorizontal size={15}/></button>
            {sessionMenuId === session.id && <div className="absolute right-2 top-9 z-30 w-40 rounded-lg border border-border bg-card p-1 shadow-xl"><button type="button" onClick={() => void renameSession(session)} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Pencil size={13}/> Rename</button>{session.rubric && session.result?.gradeResult && <button type="button" onClick={() => void addSessionToFiles(session)} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><FileText size={13}/> Add Grade Report to Files</button>}{session.result?.createdDocumentId && <button type="button" onClick={() => window.location.assign('/document/' + encodeURIComponent(String(session.result?.createdDocumentId)))} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><FileText size={13}/> Open study material</button>}{session.result?.createdKitId && <button type="button" onClick={() => window.location.assign('/kit/' + encodeURIComponent(String(session.result?.createdKitId)))} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><FileText size={13}/> Open study material</button>}<button type="button" onClick={() => void deleteSession(session)} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs text-red-300 hover:bg-secondary"><Trash2 size={13}/> Delete</button></div>}
          </div>)}{!sessions.length && <p className="px-2 py-4 text-xs leading-5 text-muted-foreground">Your saved Assistant sessions will appear here.</p>}</div>
        </aside>
        <section className="min-w-0 space-y-5">
          {choosing ? <section aria-labelledby="choose-work" className="rounded-2xl border border-border bg-card p-5 sm:p-7">
            <h2 id="choose-work" className="text-xl font-semibold">What would you like to do?</h2>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <button type="button" onClick={()=>chooseMode('create')} className="rounded-2xl border border-border bg-background p-5 text-left hover:border-primary focus-visible:ring-2 focus-visible:ring-primary">
                <Pencil size={22} className="mb-4 text-primary"/>
                <span className="block text-lg font-semibold">Create</span>
                <span className="mt-2 block text-sm leading-6 text-muted-foreground">Make flashcards, quizzes, study plans or notes. Tell Flexus what to change after you see the result.</span>
              </button>
              <button type="button" onClick={()=>chooseMode('grade')} className="rounded-2xl border border-border bg-background p-5 text-left hover:border-primary focus-visible:ring-2 focus-visible:ring-primary">
                <FileText size={22} className="mb-4 text-primary"/>
                <span className="block text-lg font-semibold">Grade</span>
                <span className="mt-2 block text-sm leading-6 text-muted-foreground">Get feedback on an assignment. Clarify a misunderstanding or turn feedback into practice.</span>
              </button>
            </div>
          </section> : <>
          <div className="flex items-center justify-between gap-2">
            <button type="button" disabled={busy||createBusy||chatBusy} onClick={startNewSession} className="text-sm font-medium text-primary">← Choose a new activity</button>
            <a href="/practice" className="text-xs text-muted-foreground">Timed practice ↗</a>
          </div>
          {assistantTab === 'create' ? (
            <section className="rounded-xl border border-border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Create Study Material</h2><p className="mt-1 text-sm text-muted-foreground">Describe what you want to make, paste notes, or attach a source file.</p>
                {(!(Number.isInteger(Number(user?.age)) && Number(user?.age) > 0) || !String(user?.grade || '').trim()) && <p className="mt-2 text-xs text-muted-foreground">Set your age and grade in Settings so the AI can match your level.</p>}</div><button type="button" disabled={createBusy} onClick={beginNewCreation} className="rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-secondary">New</button></div>
              {rubric && gradeResult && <div className="mt-4 rounded-lg border border-border bg-secondary/30 p-3"><label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={useGradeReport} onChange={event => setUseGradeReport(event.target.checked)} className="h-4 w-4 accent-primary"/>Use my grade report</label>{useGradeReport && <div className="mt-3 flex flex-wrap gap-2"><button type="button" onClick={() => { const p='Make flashcards on what I missed in my graded assignment.'; setCreatePrompt(p); void createStudyMaterial(p); }} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary">Flashcards on what I missed</button><button type="button" onClick={() => { const p='Create a practice quiz on my weakest categories from the grade report.'; setCreatePrompt(p); void createStudyMaterial(p); }} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary">Practice quiz on my weakest categories</button><button type="button" onClick={() => { const p='Create a study plan to improve my score based on my grade report.'; setCreatePrompt(p); void createStudyMaterial(p); }} className="rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary">Study plan to improve my score</button></div>}</div>}
              <input ref={fileInputRef} type="file" accept=".pdf,.docx,.pptx,.xlsx,.txt,.md,.json,.csv,.png,.jpg,.jpeg" className="hidden" onChange={chooseUpload} />
              <textarea value={createPrompt} onChange={event => setCreatePrompt(event.target.value)} rows={5} disabled={createBusy} placeholder="For example: Make a study guide on photosynthesis, create a checklist for my history project, or make 15 flashcards about fractions." className="focus-ring mt-4 w-full resize-y rounded-lg border border-input bg-background px-4 py-3 text-sm leading-6 outline-none placeholder:text-muted-foreground disabled:opacity-60" />
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => { void loadLibrary(); }} disabled={createBusy || busy || loadingLibrary} className="focus-ring inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-secondary"><FolderOpen size={15}/> Choose from Files</button>
                  <button type="button" onClick={() => fileInputRef.current?.click()} disabled={createBusy || busy} className="focus-ring inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-secondary"><Upload size={15}/> Upload file</button>
                  {sourceName && <span className="max-w-[240px] truncate rounded-md bg-secondary px-2.5 py-2 text-xs text-muted-foreground" title={sourceName}>{sourceName}</span>}
                  {sourceName && <button type="button" onClick={() => { void loadLibrary(); }} disabled={createBusy || busy || loadingLibrary} className="rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-secondary">Replace</button>}
                  {sourceName && <button type="button" onClick={() => { setSourceName(''); setSourceFileId(''); setSourceUrl(''); setSourceText(''); setSourceImageDataUrl(''); setAnnotationContext(''); }} className="rounded-md p-2 text-muted-foreground hover:bg-secondary" aria-label="Remove attached file"><X size={14}/></button>}
                </div>
                <button type="button" onClick={() => void createStudyMaterial()} disabled={createBusy || (!createPrompt.trim() && !sourceText.trim() && !sourceImageDataUrl)} className="focus-ring inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-50">{createBusy ? <Loader2 size={15} className="animate-spin"/> : <FileText size={15}/>} {createBusy ? 'Generating…' : 'Generate'}</button>
              </div>
              <p className="mt-4 text-xs text-muted-foreground">Difficulty and wording are calibrated to your profile: age {user?.age ?? 'not set'}, grade {user?.grade || 'not set'}.</p>
            </section>
          ) : (
          <>
          <section className="rounded-xl border border-border bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">1. Add your assignment</h2>
                <p className="mt-1 text-sm text-muted-foreground">Choose a supported file from Flexus or upload one from your computer.</p>
              </div>
              {sourceName && <span className="text-xs text-muted-foreground">File loaded</span>}
            </div>
            {sourceName ? (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-secondary/30 p-3">
                <div className="flex min-w-0 items-center gap-2">
                  <FileText size={18} className="shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{sourceName}</p>
                    <p className="text-xs text-muted-foreground">{annotationContext ? 'Saved annotations included as grading context' : 'Ready for rubric generation'}</p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button type="button" onClick={() => { setSourceText(''); setSourceImageDataUrl(''); setSourceName(''); setSourceFileId(''); setSourceUrl(''); setAnnotationContext(''); setRubric(null); setGradeResult(null);setGradeReply('');setClarifications([]); setGradeCompletedAt(''); setReportAssignmentName(''); setChatMessages([]); setNotice(''); setError(''); }} className="focus-ring inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-secondary">
                    <X size={14} /> Remove
                  </button>
                  <button type="button" onClick={() => { setLibraryOpen(true); void loadLibrary(); }} disabled={busy || loadingLibrary} className="focus-ring inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-secondary disabled:opacity-50">
                    <FolderOpen size={14} /> Replace
                  </button>
                  <button type="button" onClick={() => fileInputRef.current?.click()} disabled={busy} className="focus-ring inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-secondary disabled:opacity-50">
                    <Upload size={14} /> Upload
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <button type="button" onClick={() => { void loadLibrary(); }} disabled={busy || loadingLibrary} className="focus-ring flex min-h-28 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-secondary/20 px-4 py-5 text-center hover:bg-secondary/50 disabled:opacity-50">
                  {loadingLibrary ? <Loader2 size={22} className="animate-spin text-muted-foreground" /> : <FolderOpen size={22} className="text-muted-foreground" />}
                  <span className="text-sm font-semibold">Choose from Flexus Files</span>
                  <span className="text-xs text-muted-foreground">Use a file or saved document</span>
                </button>
                <button type="button" onClick={() => fileInputRef.current?.click()} disabled={busy} className="focus-ring flex min-h-28 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-secondary/20 px-4 py-5 text-center hover:bg-secondary/50 disabled:opacity-50">
                  <Upload size={22} className="text-muted-foreground" />
                  <span className="text-sm font-semibold">Upload from computer</span>
                  <span className="text-xs text-muted-foreground">PDF, Office, text, data, or image files</span>
                </button>
              </div>
            )}
            <input ref={fileInputRef} type="file" accept=".pdf,.docx,.pptx,.xlsx,.txt,.md,.json,.csv,.png,.jpg,.jpeg" className="hidden" onChange={chooseUpload} />
          </section>

          {sourceName && !rubric && (
            <section className="rounded-xl border border-border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">2. Generate your rubric</h2>
                  <p className="mt-1 text-sm text-muted-foreground">Flexus creates an age- and grade-calibrated rubric from your assignment.</p>
                </div>
                <button type="button" onClick={() => void generateRubric()} disabled={busy||createBusy} className="focus-ring inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                  {busy && !gradeResult ? <Loader2 size={15} className="animate-spin" /> : null}
                  {rubric ? 'Regenerate Rubric' : 'Generate Rubric'}
                </button>
              </div>
            </section>
          )}

          {rubric && <article className="rounded-xl border border-border bg-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Step 2 · Review rubric</p><h2 className="mt-1 text-xl font-semibold">{rubric.title}</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">{rubric.assignmentSummary}</p></div>
              <span className="rounded-lg bg-secondary px-3 py-2 text-sm font-semibold tabular-nums">{rubric.totalPoints} points</span>
            </div>
            <div className="mt-4 space-y-3">{rubric.categories.map((category, index) => <section key={category.name + index} className="rounded-lg border border-border p-4">
              <div className="flex items-center justify-between gap-3"><h3 className="font-semibold">{category.name}</h3><span className="text-sm font-semibold text-muted-foreground">{category.weight}%</span></div>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">{category.description}</p>
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm leading-6">{category.criteria.map((criterion, criterionIndex) => <li key={criterionIndex}>{criterion}</li>)}</ul>
            </section>)}</div>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => void gradeThis()} disabled={busy||createBusy} className="focus-ring inline-flex h-12 items-center justify-center rounded-lg bg-primary px-7 text-base font-semibold text-primary-foreground shadow-sm disabled:opacity-50">{busy ? 'Grading…' : 'Grade This'}</button>
            </div>
          </article>}

          {gradeResult && <article id="grade-result" className="scroll-mt-20 rounded-xl border border-border bg-card p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">{activeSessionId&&<TopicTag item={"grade:"+activeSessionId}/>}<a href="/practice?view=mistakes" className="text-sm text-primary">Open mistake log →</a></div>
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
              <div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Step 3 · Your grade</p><div className="mt-1 flex items-baseline gap-3"><span className="text-4xl font-semibold tabular-nums">{gradeResult.score}%</span><span className="text-2xl font-semibold text-muted-foreground">{gradeResult.grade}</span></div></div>
              <p className="max-w-xl text-sm leading-6 text-muted-foreground">{gradeResult.summary}</p>
            </div>
            <section className="mt-4 w-full rounded-2xl border border-primary/20 bg-primary/5 p-4">
              <label className="block font-semibold" htmlFor="grade-reply">Follow up on your grade</label>
              <p className="mt-1 text-sm text-muted-foreground">Point out something Flexus missed, or describe what you want to study.</p>
              <textarea id="grade-reply" value={gradeReply} onChange={e=>setGradeReply(e.target.value)} disabled={busy||createBusy} maxLength={1500} rows={3} placeholder="My evidence is in paragraph 3. Or try “Make 5 flashcards on my weak areas.”" className="mt-3 w-full rounded-xl border border-border bg-background p-3 text-sm"/>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={!gradeReply.trim()||busy||createBusy||!rubric||(!sourceText.trim()&&!sourceImageDataUrl)} onClick={()=>void gradeThis(gradeReply.trim())} className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">Recheck grade</button>
                <button type="button" disabled={!gradeReply.trim()||busy||createBusy} onClick={()=>void createStudyMaterial(gradeReply)} className="rounded-full border border-primary/40 bg-background px-4 py-2 text-sm font-semibold text-primary disabled:opacity-50">Create study material</button>
              </div>
              {(!rubric||(!sourceText.trim()&&!sourceImageDataUrl))&&<p className="mt-2 text-xs">Rechecking needs the original assignment and rubric. You can still create practice from the report.</p>}
              {clarifications.length>0&&<p className="mt-2 text-sm">Last clarification · {clarifications.at(-1)}</p>}
            </section>
            <div className="mt-5 space-y-3">{gradeResult.categories.map((category, index) => <section key={category.name + index} className="rounded-lg border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{category.name}</h3><span className="text-sm font-semibold tabular-nums">{category.score}/{category.maxScore}</span></div>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{category.feedback}</p>
              {category.status && <p className="mt-2 text-xs font-medium text-muted-foreground">Status: {category.status}</p>}
            </section>)}</div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <section className="rounded-lg bg-secondary/40 p-4"><h3 className="text-sm font-semibold">Strengths</h3><ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-muted-foreground">{gradeResult.strengths.map((item, index) => <li key={index}>{item}</li>)}</ul></section>
              <section className="rounded-lg bg-secondary/40 p-4"><h3 className="text-sm font-semibold">Next steps</h3><ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-muted-foreground">{gradeResult.nextSteps.map((item, index) => <li key={index}>{item}</li>)}</ul></section>
            </div>
            {shouldEmphasizeHints && <section className="mt-5 rounded-xl border border-primary/40 bg-secondary/30 p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Extra support</p>
              <h3 className="mt-1 text-lg font-semibold">Hints to help you improve</h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">These hints guide your thinking without giving away complete answers.</p>
              {gradeResult.targetedHints?.length ? <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6">{gradeResult.targetedHints.map((hint, index) => <li key={index}>{hint}</li>)}</ul> : <p className="mt-3 text-sm text-muted-foreground">No targeted hints were returned for this result.</p>}
            </section>}
          </article>}

          {(busy || chatBusy) && <p className="text-sm text-muted-foreground">{busy ? 'Working on your assignment…' : 'Thinking…'}</p>}
          {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
          {!sourceName && !gradeResult && <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">Your grading workspace will appear here after you add an assignment.</p>}
          </>)}
              {createBusy && <div className="interactive-generation-status mt-4 space-y-2" role="status"><p className="text-sm text-muted-foreground">{createProgress}</p><div className="h-1.5 overflow-hidden rounded-full bg-secondary"><div className="interactive-progress-fill h-full w-2/3 animate-pulse rounded-full bg-primary"/></div></div>}
              {createError && <div role="alert" className="mt-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"><p>{createError}</p>{createErrorDetail && <p className="mt-1 text-xs opacity-80">{createErrorDetail}</p>}</div>}
              {creations.length > 0 && <div id="assistant-results" className="scroll-mt-20 mt-5 rounded-2xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-sm font-semibold" htmlFor="assistant-creation-select">Saved creations</label>
                  <select disabled={createBusy||busy} id="assistant-creation-select" value={activeCreationId} onChange={event => { const item = creations.find(entry => entry.id === event.target.value); if (item) selectCreation(item); }} className="min-w-0 flex-1 rounded-md border border-input bg-card px-2 py-2 text-xs">
                    {creations.slice().sort((a,b) => String(b.created_at).localeCompare(String(a.created_at))).map(item => <option key={item.id} value={item.id}>{item.title} · {item.type} · {new Date(item.created_at).toLocaleString()}</option>)}
                  </select>
                </div>
                {activeCreation ? <div className="mt-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
                    <button type="button" onClick={() => openCreation(activeCreation)} className="rounded-md border border-border px-2.5 py-2 text-xs hover:bg-secondary">{activeCreation.content?.documentId || activeCreation.content?.document_id ? 'Open in editor' : 'Open in Files'}</button>
                    <button disabled={createBusy||busy} type="button" onClick={() => void revise(activeCreation,'Make a fresh version of this material with new examples.')} className="rounded-md border border-border px-2.5 py-2 text-xs hover:bg-secondary">Regenerate</button>
                    <button disabled={createBusy||busy} type="button" onClick={() => void renameCreation(activeCreation)} className="rounded-md border border-border px-2.5 py-2 text-xs hover:bg-secondary">Rename</button>
                    <button disabled={createBusy||busy} type="button" onClick={() => void deleteCreation(activeCreation)} className="rounded-md border border-border px-2.5 py-2 text-xs text-destructive hover:bg-secondary">Delete</button>
                  </div>
                  <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4">
                    <label htmlFor="revision" className="block font-semibold">Edit with AI</label>
                    <textarea id="revision" rows={2} maxLength={1500} value={revision} disabled={createBusy||busy} onChange={e=>setRevision(e.target.value)} className="mt-2 w-full rounded-xl border border-border bg-background p-3 text-sm" placeholder="Make this easier to understand and add examples."/>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-muted-foreground">The original stays in Saved creations.</span>
                      <button type="button" disabled={!revision.trim()||createBusy||busy} onClick={()=>void revise(activeCreation,revision)} className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">Save edited version</button>
                    </div>
                  </div>
                  {preview}
                </div> : <p className="mt-3 text-sm text-muted-foreground">Select a saved creation or click New to make another.</p>}
              </div>}
          {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
          {sessionSaveStatus && <p role="status" className={sessionSaveStatus === 'error' ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>{sessionSaveStatus === 'error' ? 'Could not save' : sessionSaveStatus === 'saving' ? 'Saving…' : 'Saved'}</p>}
          </>}
        </section>

        {askPanelOpen && <aside className="flex min-h-[70vh] min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card lg:sticky lg:top-4 lg:h-[calc(100dvh-2rem)] lg:min-h-[560px]">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div><h2 className="font-semibold">Ask AI</h2><p className="text-xs text-muted-foreground">{sourceName ? 'Using your loaded file and grade as context' : 'General study questions'}</p></div>
            <button type="button" onClick={() => setAskPanelOpen(false)} aria-label="Close Ask AI panel" className="rounded-md p-2 text-muted-foreground hover:bg-secondary hover:text-foreground"><X size={16} /></button>
          </div>
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {chatMessages.length === 0 && <div className="py-8 text-center"><MessageCircle size={24} className="mx-auto text-muted-foreground" /><p className="mt-3 text-sm font-medium">Ask a study question</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{sourceName ? 'Ask about the assignment, rubric, feedback, or a question in your file.' : 'Ask for an explanation, study strategy, or help understanding a topic.'}</p></div>}
            {chatMessages.map((message, index) => message.role === 'user'
              ? <div key={index} className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-md bg-primary px-3 py-2.5 text-sm leading-6 text-primary-foreground"><p className="whitespace-pre-wrap">{message.content}</p></div>
              : <article key={index} className="min-w-0 text-sm leading-6 text-foreground"><AssistantMarkdown content={message.content} /></article>)}
            {chatBusy && <p className="text-xs text-muted-foreground">Thinking…</p>}
          </div>
          <form onSubmit={sendMessage} className="border-t border-border p-3">
            {intent&&<div className="mb-3 rounded-xl bg-primary/5 p-3 text-sm">
              <p>{reviewRequest?"Nothing has changed yet. ":""}Review your request in {intent==="files"?"Files":"Calendar"} before saving. {reviewRequest&&"Or press Send again to ask for advice."}</p>
              <button type="button" className="mt-2 rounded-full bg-primary px-3 py-2 text-xs text-primary-foreground" onClick={()=>{
                try{openDraft(intent,{title:chatInput.trim().slice(0,500),notes:""})}catch{setError("Could not open this draft. Check your browser storage.")}
              }}>{intent==="files"?"Organize in Files":"Draft in Calendar"}</button>
            </div>}
            <div className="flex items-end gap-2 rounded-xl border border-input bg-background p-2">
              <textarea value={chatInput} onChange={event => {setChatInput(event.target.value);setReviewRequest(false)}} rows={2} disabled={chatBusy || busy} placeholder="Ask a study question…" className="focus-ring max-h-32 min-h-10 flex-1 resize-y bg-transparent px-2 py-1.5 text-sm leading-5 outline-none placeholder:text-muted-foreground disabled:opacity-60" />
              <button type="submit" disabled={!chatInput.trim() || chatBusy || busy} aria-label="Send message" className="focus-ring inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground disabled:opacity-50"><Send size={16} /></button>
            </div>
          </form>
        </aside>}
      </div>

      {libraryOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setLibraryOpen(false); }}>
        <div role="dialog" aria-modal="true" aria-labelledby="assistant-files-title" className="max-h-[80vh] w-full max-w-xl overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
          <div className="flex items-center justify-between border-b border-border px-5 py-4"><div><h3 id="assistant-files-title" className="font-semibold">Choose from Files</h3><p className="mt-1 text-xs text-muted-foreground">Select a supported file or saved document to grade.</p></div><button type="button" onClick={() => setLibraryOpen(false)} aria-label="Close file picker" className="rounded-md p-2 hover:bg-secondary"><X size={17} /></button></div>
          <div className="max-h-[60vh] overflow-y-auto p-3">
            {libraryItems.length === 0 ? <p className="p-5 text-center text-sm text-muted-foreground">No supported files or documents were found.</p> : libraryItems.map(item => <button key={item.kind + item.id} type="button" onClick={() => void chooseLibraryItem(item)} disabled={busy} className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left hover:bg-secondary disabled:opacity-50"><FileText size={17} className="shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate text-sm">{item.name}</span><span className="text-xs text-muted-foreground">{item.kind === 'document' ? 'Flexus document' : 'File'}</span></button>)}
          </div>
        </div>
      </div>}
    </main>
  );
}
