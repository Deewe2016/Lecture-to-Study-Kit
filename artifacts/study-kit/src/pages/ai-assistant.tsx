import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { FileText, FolderOpen, Loader2, Maximize2, Minimize2, MessageSquare, Save, Send, Upload, X } from 'lucide-react';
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

async function extractFileText(file: File): Promise<string> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return extractPdfText(file);
  if (/\.docx$/i.test(file.name) || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return extractDocxText(file);
  if (file.type.startsWith('text/') || /\.(txt|md|csv|html|rtf)$/i.test(file.name)) return file.text();
  throw new Error('Supported uploads are PDF, Word documents (.docx), and text files. Flexus documents are also supported.');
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
  const [sourceName, setSourceName] = useState('');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<'rubric' | 'grade' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [rubric, setRubric] = useState<Rubric | null>(null);
  const [gradeResult, setGradeResult] = useState<GradeResult | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);

  const apiRequest = async (action: string, payload: Record<string, unknown>) => {
    const requestBody = { action, ...payload };
    if (action === 'ask') console.log('Ask AI frontend request:', requestBody);
    const response = await fetch('/api/ai-assistant', {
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
    return extractFileText(new File([blob], file.name, { type: file.type || blob.type }));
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
        .filter((file: FileRow) => /\.pdf$|\.docx$|\.txt$|\.md$|\.csv$|\.html$|\.rtf$/i.test(file.name) || file.type === 'application/pdf' || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || file.type.startsWith('text/'))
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
    try {
      const text = item.document ? flattenDocument(item.document.content) : await readExistingFile(item.file!);
      if (!text.trim()) throw new Error('This file does not contain readable text.');
      setSourceText(text.slice(0, 24000));
      setSourceName(item.name);
      setRubric(null);
      setGradeResult(null);
      setLibraryOpen(false);
      setNotice('File loaded. Generate a rubric to review it before grading.');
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
    try {
      const text = await extractFileText(file);
      if (!text.trim()) throw new Error('No readable text was found in this file.');
      setSourceText(text.slice(0, 24000));
      setSourceName(file.name);
      setRubric(null);
      setGradeResult(null);
      setNotice('File loaded. Generate a rubric to review it before grading.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read this file.');
    } finally {
      setBusy(false);
    }
  };

  const generateRubric = async () => {
    if (!sourceText.trim() || !user) return;
    setBusy(true);
    setError('');
    setNotice('');
    setGradeResult(null);
    try {
      const data = await apiRequest('rubric', {
        content: sourceText,
        fileName: sourceName,
        profile: { age: user.age ?? null, grade: user.grade || 'Not provided' },
      });
      setRubric(data.rubric as Rubric);
      setNotice('Review the rubric below. You can save it or use it to grade this file.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate a rubric.');
    } finally {
      setBusy(false);
    }
  };

  const saveToFiles = async (kind: 'rubric' | 'grade') => {
    if (!user || !rubric) return;
    const payload = kind === 'rubric' ? rubric : { rubric, grade: gradeResult, sourceFile: sourceName };
    const name = kind === 'rubric' ? sourceName.replace(/\.[^.]+$/, '') + ' - Rubric.json' : sourceName.replace(/\.[^.]+$/, '') + ' - Grading Result.json';
    const file = new File([JSON.stringify(payload, null, 2)], name, { type: 'application/json' });
    setSaving(kind);
    setError('');
    setNotice('');
    let storagePath = '';
    try {
      const rootResponse = await authenticatedFetch(
        SUPABASE_URL + '/rest/v1/folders?select=id&owner_id=eq.' + encodeURIComponent(user.id) + '&parent_folder_id=is.null&name=eq.My%20Files&limit=1',
        { headers: { apikey: SUPABASE_ANON_KEY } },
      );
      let roots = await rootResponse.json().catch(() => []);
      if (!rootResponse.ok) throw new Error('Could not find your My Files folder.');
      let folderId = roots?.[0]?.id;
      if (!folderId) {
        const createRoot = await authenticatedFetch(SUPABASE_URL + '/rest/v1/folders?select=id', {
          method: 'POST',
          headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation' },
          body: JSON.stringify({ name: 'My Files', owner_id: user.id, parent_folder_id: null }),
        });
        roots = await createRoot.json().catch(() => []);
        if (!createRoot.ok || !roots?.[0]?.id) throw new Error('Could not create your My Files folder.');
        folderId = roots[0].id;
      }
      storagePath = user.id + '/' + folderId + '/' + Date.now() + '-' + name.replace(/[^a-zA-Z0-9._-]+/g, '_');
      const upload = await authenticatedFetch(SUPABASE_URL + '/storage/v1/object/user-files/' + storagePath.split('/').map(encodeURIComponent).join('/'), {
        method: 'POST',
        headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': file.type, 'x-upsert': 'false' },
        body: file,
      });
      if (!upload.ok) throw new Error('Could not upload the saved result to Files.');
      const createRow = await authenticatedFetch(SUPABASE_URL + '/rest/v1/files?select=id', {
        method: 'POST',
        headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({ name, folder_id: folderId, owner_id: user.id, storage_path: storagePath, size: file.size, type: file.type }),
      });
      if (!createRow.ok) throw new Error('The result uploaded, but its Files card could not be created.');
      setNotice(kind === 'rubric' ? 'Rubric saved to your Files page.' : 'Grading result saved to your Files page.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save to Files.');
      if (storagePath) {
        await authenticatedFetch(SUPABASE_URL + '/storage/v1/object/user-files/' + storagePath.split('/').map(encodeURIComponent).join('/'), { method: 'DELETE', headers: { apikey: SUPABASE_ANON_KEY } }).catch(() => undefined);
      }
    } finally {
      setSaving(null);
    }
  };

  const gradeThis = async () => {
    if (!rubric || !sourceText.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await apiRequest('grade', { content: sourceText, fileName: sourceName, rubric, profile: { age: user?.age ?? null, grade: user?.grade || 'Not provided' } });
      setGradeResult(data.result as GradeResult);
      setNotice('Grading is complete. Review the feedback and targeted hints below.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not grade this file.');
    } finally {
      setBusy(false);
    }
  };

  const sendChat = async (event: FormEvent) => {
    event.preventDefault();
    const question = chatInput.trim();
    if (!question || chatBusy) return;
    const history = [...chatMessages, { role: 'user' as const, content: question }];
    setChatMessages(history);
    setChatInput('');
    setChatBusy(true);
    setError('');
    try {
      const data = await apiRequest('ask', {
        messages: history.slice(-12),
        profile: { age: user?.age ?? null, grade: user?.grade || 'Not provided' },
      });
      setChatMessages(current => [...current, { role: 'assistant', content: String(data.answer || 'I can only help with study-related questions.') }]);
    } catch (e) {
      console.error('Ask AI request failed:', e, {
        endpoint: '/api/ai-assistant',
        action: 'ask',
        request: {
          messages: history.slice(-12),
          profile: { age: user?.age ?? null, grade: user?.grade || 'Not provided' },
        },
      });
      const errorMessage = e instanceof Error ? e.message : String(e);
      setChatMessages(current => [...current, { role: 'assistant', content: `Ask AI error: ${errorMessage || 'Unknown error. Check the browser console for details.'}` }]);
    } finally {
      setChatBusy(false);
    }
  };

  return (
    <main ref={assistantPageRef} className={`workspace-main mx-auto w-full space-y-6 px-5 py-8 md:px-8 ${isFullscreen ? 'fixed inset-0 z-[100] h-dvh max-w-none overflow-y-auto bg-background' : 'max-w-5xl'}`}>
      <header className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Flexus workspace</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">AI Assistant</h1>
          <p className="mt-1 text-sm text-muted-foreground">Review assignments, build a rubric, and get study support calibrated to your level.</p>
        </div>
        <button type="button" onClick={() => void toggleFullscreen()} aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} className="focus-ring inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-secondary">
          {isFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
        </button>
      </header>

      {(!user?.age || !user?.grade) && (
        <div className="rounded-lg border border-border bg-secondary/40 px-4 py-3 text-sm text-muted-foreground">
          Please set your age and grade in Settings so the AI can personalize grading for you.{' '}
          <Link href="/settings" className="font-medium text-foreground underline underline-offset-4 hover:opacity-80">Go to Settings</Link>
        </div>
      )}

      <section className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Grading</h2>
            <p className="mt-1 text-sm text-muted-foreground">Choose an assignment file to create a rubric and evaluate the work.</p>
          </div>
          <div className="text-right text-xs text-muted-foreground">{user?.age ? 'Age ' + user.age : 'Age not set'} · {user?.grade || 'Grade not set'}</div>
        </div>
        <div className="mt-5 rounded-lg border border-dashed border-border bg-background/70 p-5">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => fileInputRef.current?.click()} disabled={busy} className="focus-ring inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"><Upload size={16} /> Upload from computer</button>
            <button type="button" onClick={() => void loadLibrary()} disabled={busy || loadingLibrary} className="focus-ring inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-medium hover:bg-secondary disabled:opacity-50">{loadingLibrary ? <Loader2 className="animate-spin" size={16} /> : <FolderOpen size={16} />} Choose from Files</button>
            <input ref={fileInputRef} type="file" accept=".pdf,.docx,.txt,.md,.csv,.html,.rtf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/*" className="hidden" onChange={chooseUpload} />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Supported: PDF, Word (.docx), and text files, plus documents already saved in Flexus Files.</p>
          {sourceName && <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2.5"><div className="flex min-w-0 items-center gap-2 text-sm"><FileText size={16} className="shrink-0 text-muted-foreground" /><span className="truncate">{sourceName}</span><span className="shrink-0 text-xs text-muted-foreground">{sourceText.length.toLocaleString()} characters</span></div><button type="button" aria-label="Remove selected file" onClick={() => { setSourceText(''); setSourceName(''); setRubric(null); setGradeResult(null); }} className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"><X size={16} /></button></div>}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => void generateRubric()} disabled={!sourceText.trim() || busy} className="focus-ring h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Working…' : 'Generate Rubric'}</button>
          {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
        </div>
        {error && <p role="alert" className="mt-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

        {rubric && <div className="mt-6 border-t border-border pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h3 className="text-base font-semibold">{rubric.title}</h3><p className="mt-1 text-xs text-muted-foreground">{rubric.assignmentSummary}</p></div>
            <div className="text-sm font-medium tabular-nums">{rubric.totalPoints} points</div>
          </div>
          <div className="mt-4 space-y-3">
            {rubric.categories.map((category, index) => <article key={category.name + index} className="rounded-lg border border-border p-4">
              <div className="flex items-center justify-between gap-3"><h4 className="font-medium">{category.name}</h4><span className="text-xs text-muted-foreground">{category.weight}%</span></div>
              <p className="mt-1 text-sm text-muted-foreground">{category.description}</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{category.criteria.map((criterion, criterionIndex) => <li key={criterionIndex}>{criterion}</li>)}</ul>
            </article>)}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={() => void saveToFiles('rubric')} disabled={saving !== null} className="focus-ring inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-secondary disabled:opacity-50"><Save size={15} /> {saving === 'rubric' ? 'Saving…' : 'Save Rubric to Files'}</button>
            <button type="button" onClick={() => void gradeThis()} disabled={busy} className="focus-ring h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? 'Grading…' : 'Grade This'}</button>
          </div>
        </div>}

        {gradeResult && <div className="mt-6 border-t border-border pt-5">
          <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Overall result</p><div className="mt-1 flex items-baseline gap-2"><span className="text-3xl font-semibold tabular-nums">{gradeResult.score}%</span><span className="text-lg font-medium text-muted-foreground">{gradeResult.grade}</span></div></div><p className="max-w-xl text-sm text-muted-foreground">{gradeResult.summary}</p></div>
          <div className="mt-4 space-y-3">
            {gradeResult.categories.map((category, index) => <article key={category.name + index} className="rounded-lg border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-medium">{category.name}</h4><span className="text-sm font-semibold tabular-nums">{category.score}/{category.maxScore}</span></div>
              <p className="mt-2 text-sm text-muted-foreground">{category.feedback}</p>
              {category.status && <p className="mt-2 text-xs font-medium text-muted-foreground">Status: {category.status}</p>}
            </article>)}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg bg-secondary/40 p-4"><h4 className="text-sm font-semibold">Strengths</h4><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{gradeResult.strengths.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
            <div className="rounded-lg bg-secondary/40 p-4"><h4 className="text-sm font-semibold">Next steps</h4><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{gradeResult.nextSteps.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
          </div>
          {gradeResult.targetedHints?.length > 0 && <div className="mt-4 rounded-lg border border-primary/30 p-4"><h4 className="text-sm font-semibold">Targeted hints</h4><p className="mt-1 text-xs text-muted-foreground">Use these prompts to improve your work. They guide your next step without giving away a full answer.</p><ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{gradeResult.targetedHints.map((hint, index) => <li key={index}>{hint}</li>)}</ul></div>}
          <button type="button" onClick={() => void saveToFiles('grade')} disabled={saving !== null} className="focus-ring mt-4 inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-secondary disabled:opacity-50"><Save size={15} /> {saving === 'grade' ? 'Saving…' : 'Save Grading Result to Files'}</button>
        </div>}
      </section>

      <section className="flex min-h-[420px] flex-col rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <div className="flex items-center gap-3 border-b border-border pb-4"><div className="flex h-9 w-9 items-center justify-center rounded-lg bg-secondary"><MessageSquare size={18} /></div><div><h2 className="text-lg font-semibold">Ask AI</h2><p className="mt-0.5 text-xs text-muted-foreground">Study-related explanations, writing guidance, practice, and study strategies.</p></div></div>
        <div className="flex-1 space-y-4 overflow-y-auto py-5">
          {chatMessages.length === 0 && <p className="text-sm text-muted-foreground">Ask about a concept, get feedback on an essay plan, create practice questions, or build a study strategy.</p>}
          {chatMessages.map((message, index) => message.role === 'user' ? (
            <div key={index} className="ml-auto w-fit max-w-[85%] rounded-xl bg-primary px-4 py-3 text-[15px] leading-6 text-primary-foreground">
              <p className="whitespace-pre-wrap">{message.content}</p>
            </div>
          ) : (
            <article key={index} className="min-w-0">
              <AssistantMarkdown content={message.content} />
            </article>
          ))}
          {chatBusy && <p className="text-sm text-muted-foreground">Thinking…</p>}
        </div>
        <form onSubmit={sendChat} className="mt-2 flex items-end gap-2 border-t border-border pt-4">
          <textarea value={chatInput} onChange={event => setChatInput(event.target.value)} rows={2} placeholder="Ask a study-related question…" className="focus-ring min-h-11 flex-1 resize-y rounded-lg border border-input bg-background px-3 py-2.5 text-sm outline-none" />
          <button type="submit" disabled={!chatInput.trim() || chatBusy} aria-label="Send message" className="focus-ring inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground disabled:opacity-50"><Send size={17} /></button>
        </form>
      </section>

      {libraryOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setLibraryOpen(false); }}>
        <div role="dialog" aria-modal="true" aria-labelledby="assistant-files-title" className="max-h-[80vh] w-full max-w-xl overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
          <div className="flex items-center justify-between border-b border-border px-5 py-4"><div><h3 id="assistant-files-title" className="font-semibold">Choose from Files</h3><p className="mt-1 text-xs text-muted-foreground">Select a document to use for grading.</p></div><button type="button" onClick={() => setLibraryOpen(false)} aria-label="Close file picker" className="rounded-md p-2 hover:bg-secondary"><X size={17} /></button></div>
          <div className="max-h-[60vh] overflow-y-auto p-3">
            {libraryItems.length === 0 ? <p className="p-5 text-center text-sm text-muted-foreground">No supported files or documents were found.</p> : libraryItems.map(item => <button key={item.kind + item.id} type="button" onClick={() => void chooseLibraryItem(item)} disabled={busy} className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left hover:bg-secondary disabled:opacity-50"><FileText size={17} className="shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate text-sm">{item.name}</span><span className="text-xs text-muted-foreground">{item.kind === 'document' ? 'Flexus document' : 'File'}</span></button>)}
          </div>
        </div>
      </div>}
    </main>
  );
}
, '
      displayMath: [['$$', '$$'], ['\\\\[', '\\\\]']],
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
  const html = DOMPurify.sanitize(markdownParser.parse(content) as string);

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

async function extractFileText(file: File): Promise<string> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return extractPdfText(file);
  if (/\.docx$/i.test(file.name) || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return extractDocxText(file);
  if (file.type.startsWith('text/') || /\.(txt|md|csv|html|rtf)$/i.test(file.name)) return file.text();
  throw new Error('Supported uploads are PDF, Word documents (.docx), and text files. Flexus documents are also supported.');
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
  const [sourceName, setSourceName] = useState('');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<'rubric' | 'grade' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [rubric, setRubric] = useState<Rubric | null>(null);
  const [gradeResult, setGradeResult] = useState<GradeResult | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);

  const apiRequest = async (action: string, payload: Record<string, unknown>) => {
    const requestBody = { action, ...payload };
    if (action === 'ask') console.log('Ask AI frontend request:', requestBody);
    const response = await fetch('/api/ai-assistant', {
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
    return extractFileText(new File([blob], file.name, { type: file.type || blob.type }));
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
        .filter((file: FileRow) => /\.pdf$|\.docx$|\.txt$|\.md$|\.csv$|\.html$|\.rtf$/i.test(file.name) || file.type === 'application/pdf' || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || file.type.startsWith('text/'))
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
    try {
      const text = item.document ? flattenDocument(item.document.content) : await readExistingFile(item.file!);
      if (!text.trim()) throw new Error('This file does not contain readable text.');
      setSourceText(text.slice(0, 24000));
      setSourceName(item.name);
      setRubric(null);
      setGradeResult(null);
      setLibraryOpen(false);
      setNotice('File loaded. Generate a rubric to review it before grading.');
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
    try {
      const text = await extractFileText(file);
      if (!text.trim()) throw new Error('No readable text was found in this file.');
      setSourceText(text.slice(0, 24000));
      setSourceName(file.name);
      setRubric(null);
      setGradeResult(null);
      setNotice('File loaded. Generate a rubric to review it before grading.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read this file.');
    } finally {
      setBusy(false);
    }
  };

  const generateRubric = async () => {
    if (!sourceText.trim() || !user) return;
    setBusy(true);
    setError('');
    setNotice('');
    setGradeResult(null);
    try {
      const data = await apiRequest('rubric', {
        content: sourceText,
        fileName: sourceName,
        profile: { age: user.age ?? null, grade: user.grade || 'Not provided' },
      });
      setRubric(data.rubric as Rubric);
      setNotice('Review the rubric below. You can save it or use it to grade this file.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate a rubric.');
    } finally {
      setBusy(false);
    }
  };

  const saveToFiles = async (kind: 'rubric' | 'grade') => {
    if (!user || !rubric) return;
    const payload = kind === 'rubric' ? rubric : { rubric, grade: gradeResult, sourceFile: sourceName };
    const name = kind === 'rubric' ? sourceName.replace(/\.[^.]+$/, '') + ' - Rubric.json' : sourceName.replace(/\.[^.]+$/, '') + ' - Grading Result.json';
    const file = new File([JSON.stringify(payload, null, 2)], name, { type: 'application/json' });
    setSaving(kind);
    setError('');
    setNotice('');
    let storagePath = '';
    try {
      const rootResponse = await authenticatedFetch(
        SUPABASE_URL + '/rest/v1/folders?select=id&owner_id=eq.' + encodeURIComponent(user.id) + '&parent_folder_id=is.null&name=eq.My%20Files&limit=1',
        { headers: { apikey: SUPABASE_ANON_KEY } },
      );
      let roots = await rootResponse.json().catch(() => []);
      if (!rootResponse.ok) throw new Error('Could not find your My Files folder.');
      let folderId = roots?.[0]?.id;
      if (!folderId) {
        const createRoot = await authenticatedFetch(SUPABASE_URL + '/rest/v1/folders?select=id', {
          method: 'POST',
          headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation' },
          body: JSON.stringify({ name: 'My Files', owner_id: user.id, parent_folder_id: null }),
        });
        roots = await createRoot.json().catch(() => []);
        if (!createRoot.ok || !roots?.[0]?.id) throw new Error('Could not create your My Files folder.');
        folderId = roots[0].id;
      }
      storagePath = user.id + '/' + folderId + '/' + Date.now() + '-' + name.replace(/[^a-zA-Z0-9._-]+/g, '_');
      const upload = await authenticatedFetch(SUPABASE_URL + '/storage/v1/object/user-files/' + storagePath.split('/').map(encodeURIComponent).join('/'), {
        method: 'POST',
        headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': file.type, 'x-upsert': 'false' },
        body: file,
      });
      if (!upload.ok) throw new Error('Could not upload the saved result to Files.');
      const createRow = await authenticatedFetch(SUPABASE_URL + '/rest/v1/files?select=id', {
        method: 'POST',
        headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({ name, folder_id: folderId, owner_id: user.id, storage_path: storagePath, size: file.size, type: file.type }),
      });
      if (!createRow.ok) throw new Error('The result uploaded, but its Files card could not be created.');
      setNotice(kind === 'rubric' ? 'Rubric saved to your Files page.' : 'Grading result saved to your Files page.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save to Files.');
      if (storagePath) {
        await authenticatedFetch(SUPABASE_URL + '/storage/v1/object/user-files/' + storagePath.split('/').map(encodeURIComponent).join('/'), { method: 'DELETE', headers: { apikey: SUPABASE_ANON_KEY } }).catch(() => undefined);
      }
    } finally {
      setSaving(null);
    }
  };

  const gradeThis = async () => {
    if (!rubric || !sourceText.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await apiRequest('grade', { content: sourceText, fileName: sourceName, rubric, profile: { age: user?.age ?? null, grade: user?.grade || 'Not provided' } });
      setGradeResult(data.result as GradeResult);
      setNotice('Grading is complete. Review the feedback and targeted hints below.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not grade this file.');
    } finally {
      setBusy(false);
    }
  };

  const sendChat = async (event: FormEvent) => {
    event.preventDefault();
    const question = chatInput.trim();
    if (!question || chatBusy) return;
    const history = [...chatMessages, { role: 'user' as const, content: question }];
    setChatMessages(history);
    setChatInput('');
    setChatBusy(true);
    setError('');
    try {
      const data = await apiRequest('ask', {
        messages: history.slice(-12),
        profile: { age: user?.age ?? null, grade: user?.grade || 'Not provided' },
      });
      setChatMessages(current => [...current, { role: 'assistant', content: String(data.answer || 'I can only help with study-related questions.') }]);
    } catch (e) {
      console.error('Ask AI request failed:', e, {
        endpoint: '/api/ai-assistant',
        action: 'ask',
        request: {
          messages: history.slice(-12),
          profile: { age: user?.age ?? null, grade: user?.grade || 'Not provided' },
        },
      });
      const errorMessage = e instanceof Error ? e.message : String(e);
      setChatMessages(current => [...current, { role: 'assistant', content: `Ask AI error: ${errorMessage || 'Unknown error. Check the browser console for details.'}` }]);
    } finally {
      setChatBusy(false);
    }
  };

  return (
    <main ref={assistantPageRef} className={`workspace-main mx-auto w-full space-y-6 px-5 py-8 md:px-8 ${isFullscreen ? 'fixed inset-0 z-[100] h-dvh max-w-none overflow-y-auto bg-background' : 'max-w-5xl'}`}>
      <header className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Flexus workspace</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">AI Assistant</h1>
          <p className="mt-1 text-sm text-muted-foreground">Review assignments, build a rubric, and get study support calibrated to your level.</p>
        </div>
        <button type="button" onClick={() => void toggleFullscreen()} aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} className="focus-ring inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-secondary">
          {isFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
        </button>
      </header>

      {(!user?.age || !user?.grade) && (
        <div className="rounded-lg border border-border bg-secondary/40 px-4 py-3 text-sm text-muted-foreground">
          Please set your age and grade in Settings so the AI can personalize grading for you.{' '}
          <Link href="/settings" className="font-medium text-foreground underline underline-offset-4 hover:opacity-80">Go to Settings</Link>
        </div>
      )}

      <section className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Grading</h2>
            <p className="mt-1 text-sm text-muted-foreground">Choose an assignment file to create a rubric and evaluate the work.</p>
          </div>
          <div className="text-right text-xs text-muted-foreground">{user?.age ? 'Age ' + user.age : 'Age not set'} · {user?.grade || 'Grade not set'}</div>
        </div>
        <div className="mt-5 rounded-lg border border-dashed border-border bg-background/70 p-5">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => fileInputRef.current?.click()} disabled={busy} className="focus-ring inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"><Upload size={16} /> Upload from computer</button>
            <button type="button" onClick={() => void loadLibrary()} disabled={busy || loadingLibrary} className="focus-ring inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-medium hover:bg-secondary disabled:opacity-50">{loadingLibrary ? <Loader2 className="animate-spin" size={16} /> : <FolderOpen size={16} />} Choose from Files</button>
            <input ref={fileInputRef} type="file" accept=".pdf,.docx,.txt,.md,.csv,.html,.rtf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/*" className="hidden" onChange={chooseUpload} />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Supported: PDF, Word (.docx), and text files, plus documents already saved in Flexus Files.</p>
          {sourceName && <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2.5"><div className="flex min-w-0 items-center gap-2 text-sm"><FileText size={16} className="shrink-0 text-muted-foreground" /><span className="truncate">{sourceName}</span><span className="shrink-0 text-xs text-muted-foreground">{sourceText.length.toLocaleString()} characters</span></div><button type="button" aria-label="Remove selected file" onClick={() => { setSourceText(''); setSourceName(''); setRubric(null); setGradeResult(null); }} className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"><X size={16} /></button></div>}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => void generateRubric()} disabled={!sourceText.trim() || busy} className="focus-ring h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Working…' : 'Generate Rubric'}</button>
          {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
        </div>
        {error && <p role="alert" className="mt-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

        {rubric && <div className="mt-6 border-t border-border pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h3 className="text-base font-semibold">{rubric.title}</h3><p className="mt-1 text-xs text-muted-foreground">{rubric.assignmentSummary}</p></div>
            <div className="text-sm font-medium tabular-nums">{rubric.totalPoints} points</div>
          </div>
          <div className="mt-4 space-y-3">
            {rubric.categories.map((category, index) => <article key={category.name + index} className="rounded-lg border border-border p-4">
              <div className="flex items-center justify-between gap-3"><h4 className="font-medium">{category.name}</h4><span className="text-xs text-muted-foreground">{category.weight}%</span></div>
              <p className="mt-1 text-sm text-muted-foreground">{category.description}</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{category.criteria.map((criterion, criterionIndex) => <li key={criterionIndex}>{criterion}</li>)}</ul>
            </article>)}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={() => void saveToFiles('rubric')} disabled={saving !== null} className="focus-ring inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-secondary disabled:opacity-50"><Save size={15} /> {saving === 'rubric' ? 'Saving…' : 'Save Rubric to Files'}</button>
            <button type="button" onClick={() => void gradeThis()} disabled={busy} className="focus-ring h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? 'Grading…' : 'Grade This'}</button>
          </div>
        </div>}

        {gradeResult && <div className="mt-6 border-t border-border pt-5">
          <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Overall result</p><div className="mt-1 flex items-baseline gap-2"><span className="text-3xl font-semibold tabular-nums">{gradeResult.score}%</span><span className="text-lg font-medium text-muted-foreground">{gradeResult.grade}</span></div></div><p className="max-w-xl text-sm text-muted-foreground">{gradeResult.summary}</p></div>
          <div className="mt-4 space-y-3">
            {gradeResult.categories.map((category, index) => <article key={category.name + index} className="rounded-lg border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-medium">{category.name}</h4><span className="text-sm font-semibold tabular-nums">{category.score}/{category.maxScore}</span></div>
              <p className="mt-2 text-sm text-muted-foreground">{category.feedback}</p>
              {category.status && <p className="mt-2 text-xs font-medium text-muted-foreground">Status: {category.status}</p>}
            </article>)}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg bg-secondary/40 p-4"><h4 className="text-sm font-semibold">Strengths</h4><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{gradeResult.strengths.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
            <div className="rounded-lg bg-secondary/40 p-4"><h4 className="text-sm font-semibold">Next steps</h4><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{gradeResult.nextSteps.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
          </div>
          {gradeResult.targetedHints?.length > 0 && <div className="mt-4 rounded-lg border border-primary/30 p-4"><h4 className="text-sm font-semibold">Targeted hints</h4><p className="mt-1 text-xs text-muted-foreground">Use these prompts to improve your work. They guide your next step without giving away a full answer.</p><ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{gradeResult.targetedHints.map((hint, index) => <li key={index}>{hint}</li>)}</ul></div>}
          <button type="button" onClick={() => void saveToFiles('grade')} disabled={saving !== null} className="focus-ring mt-4 inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-secondary disabled:opacity-50"><Save size={15} /> {saving === 'grade' ? 'Saving…' : 'Save Grading Result to Files'}</button>
        </div>}
      </section>

      <section className="flex min-h-[420px] flex-col rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <div className="flex items-center gap-3 border-b border-border pb-4"><div className="flex h-9 w-9 items-center justify-center rounded-lg bg-secondary"><MessageSquare size={18} /></div><div><h2 className="text-lg font-semibold">Ask AI</h2><p className="mt-0.5 text-xs text-muted-foreground">Study-related explanations, writing guidance, practice, and study strategies.</p></div></div>
        <div className="flex-1 space-y-4 overflow-y-auto py-5">
          {chatMessages.length === 0 && <p className="text-sm text-muted-foreground">Ask about a concept, get feedback on an essay plan, create practice questions, or build a study strategy.</p>}
          {chatMessages.map((message, index) => message.role === 'user' ? (
            <div key={index} className="ml-auto w-fit max-w-[85%] rounded-xl bg-primary px-4 py-3 text-[15px] leading-6 text-primary-foreground">
              <p className="whitespace-pre-wrap">{message.content}</p>
            </div>
          ) : (
            <article key={index} className="min-w-0">
              <AssistantMarkdown content={message.content} />
            </article>
          ))}
          {chatBusy && <p className="text-sm text-muted-foreground">Thinking…</p>}
        </div>
        <form onSubmit={sendChat} className="mt-2 flex items-end gap-2 border-t border-border pt-4">
          <textarea value={chatInput} onChange={event => setChatInput(event.target.value)} rows={2} placeholder="Ask a study-related question…" className="focus-ring min-h-11 flex-1 resize-y rounded-lg border border-input bg-background px-3 py-2.5 text-sm outline-none" />
          <button type="submit" disabled={!chatInput.trim() || chatBusy} aria-label="Send message" className="focus-ring inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground disabled:opacity-50"><Send size={17} /></button>
        </form>
      </section>

      {libraryOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setLibraryOpen(false); }}>
        <div role="dialog" aria-modal="true" aria-labelledby="assistant-files-title" className="max-h-[80vh] w-full max-w-xl overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
          <div className="flex items-center justify-between border-b border-border px-5 py-4"><div><h3 id="assistant-files-title" className="font-semibold">Choose from Files</h3><p className="mt-1 text-xs text-muted-foreground">Select a document to use for grading.</p></div><button type="button" onClick={() => setLibraryOpen(false)} aria-label="Close file picker" className="rounded-md p-2 hover:bg-secondary"><X size={17} /></button></div>
          <div className="max-h-[60vh] overflow-y-auto p-3">
            {libraryItems.length === 0 ? <p className="p-5 text-center text-sm text-muted-foreground">No supported files or documents were found.</p> : libraryItems.map(item => <button key={item.kind + item.id} type="button" onClick={() => void chooseLibraryItem(item)} disabled={busy} className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left hover:bg-secondary disabled:opacity-50"><FileText size={17} className="shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate text-sm">{item.name}</span><span className="text-xs text-muted-foreground">{item.kind === 'document' ? 'Flexus document' : 'File'}</span></button>)}
          </div>
        </div>
      </div>}
    </main>
  );
}
], ['\\(', '\\)']],
      displayMath: [['$$', '$$'], ['\\\\[', '\\\\]']],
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
  const html = DOMPurify.sanitize(markdownParser.parse(content) as string);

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

async function extractFileText(file: File): Promise<string> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return extractPdfText(file);
  if (/\.docx$/i.test(file.name) || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return extractDocxText(file);
  if (file.type.startsWith('text/') || /\.(txt|md|csv|html|rtf)$/i.test(file.name)) return file.text();
  throw new Error('Supported uploads are PDF, Word documents (.docx), and text files. Flexus documents are also supported.');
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
  const [sourceName, setSourceName] = useState('');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<'rubric' | 'grade' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [rubric, setRubric] = useState<Rubric | null>(null);
  const [gradeResult, setGradeResult] = useState<GradeResult | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);

  const apiRequest = async (action: string, payload: Record<string, unknown>) => {
    const requestBody = { action, ...payload };
    if (action === 'ask') console.log('Ask AI frontend request:', requestBody);
    const response = await fetch('/api/ai-assistant', {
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
    return extractFileText(new File([blob], file.name, { type: file.type || blob.type }));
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
        .filter((file: FileRow) => /\.pdf$|\.docx$|\.txt$|\.md$|\.csv$|\.html$|\.rtf$/i.test(file.name) || file.type === 'application/pdf' || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || file.type.startsWith('text/'))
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
    try {
      const text = item.document ? flattenDocument(item.document.content) : await readExistingFile(item.file!);
      if (!text.trim()) throw new Error('This file does not contain readable text.');
      setSourceText(text.slice(0, 24000));
      setSourceName(item.name);
      setRubric(null);
      setGradeResult(null);
      setLibraryOpen(false);
      setNotice('File loaded. Generate a rubric to review it before grading.');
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
    try {
      const text = await extractFileText(file);
      if (!text.trim()) throw new Error('No readable text was found in this file.');
      setSourceText(text.slice(0, 24000));
      setSourceName(file.name);
      setRubric(null);
      setGradeResult(null);
      setNotice('File loaded. Generate a rubric to review it before grading.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read this file.');
    } finally {
      setBusy(false);
    }
  };

  const generateRubric = async () => {
    if (!sourceText.trim() || !user) return;
    setBusy(true);
    setError('');
    setNotice('');
    setGradeResult(null);
    try {
      const data = await apiRequest('rubric', {
        content: sourceText,
        fileName: sourceName,
        profile: { age: user.age ?? null, grade: user.grade || 'Not provided' },
      });
      setRubric(data.rubric as Rubric);
      setNotice('Review the rubric below. You can save it or use it to grade this file.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate a rubric.');
    } finally {
      setBusy(false);
    }
  };

  const saveToFiles = async (kind: 'rubric' | 'grade') => {
    if (!user || !rubric) return;
    const payload = kind === 'rubric' ? rubric : { rubric, grade: gradeResult, sourceFile: sourceName };
    const name = kind === 'rubric' ? sourceName.replace(/\.[^.]+$/, '') + ' - Rubric.json' : sourceName.replace(/\.[^.]+$/, '') + ' - Grading Result.json';
    const file = new File([JSON.stringify(payload, null, 2)], name, { type: 'application/json' });
    setSaving(kind);
    setError('');
    setNotice('');
    let storagePath = '';
    try {
      const rootResponse = await authenticatedFetch(
        SUPABASE_URL + '/rest/v1/folders?select=id&owner_id=eq.' + encodeURIComponent(user.id) + '&parent_folder_id=is.null&name=eq.My%20Files&limit=1',
        { headers: { apikey: SUPABASE_ANON_KEY } },
      );
      let roots = await rootResponse.json().catch(() => []);
      if (!rootResponse.ok) throw new Error('Could not find your My Files folder.');
      let folderId = roots?.[0]?.id;
      if (!folderId) {
        const createRoot = await authenticatedFetch(SUPABASE_URL + '/rest/v1/folders?select=id', {
          method: 'POST',
          headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation' },
          body: JSON.stringify({ name: 'My Files', owner_id: user.id, parent_folder_id: null }),
        });
        roots = await createRoot.json().catch(() => []);
        if (!createRoot.ok || !roots?.[0]?.id) throw new Error('Could not create your My Files folder.');
        folderId = roots[0].id;
      }
      storagePath = user.id + '/' + folderId + '/' + Date.now() + '-' + name.replace(/[^a-zA-Z0-9._-]+/g, '_');
      const upload = await authenticatedFetch(SUPABASE_URL + '/storage/v1/object/user-files/' + storagePath.split('/').map(encodeURIComponent).join('/'), {
        method: 'POST',
        headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': file.type, 'x-upsert': 'false' },
        body: file,
      });
      if (!upload.ok) throw new Error('Could not upload the saved result to Files.');
      const createRow = await authenticatedFetch(SUPABASE_URL + '/rest/v1/files?select=id', {
        method: 'POST',
        headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({ name, folder_id: folderId, owner_id: user.id, storage_path: storagePath, size: file.size, type: file.type }),
      });
      if (!createRow.ok) throw new Error('The result uploaded, but its Files card could not be created.');
      setNotice(kind === 'rubric' ? 'Rubric saved to your Files page.' : 'Grading result saved to your Files page.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save to Files.');
      if (storagePath) {
        await authenticatedFetch(SUPABASE_URL + '/storage/v1/object/user-files/' + storagePath.split('/').map(encodeURIComponent).join('/'), { method: 'DELETE', headers: { apikey: SUPABASE_ANON_KEY } }).catch(() => undefined);
      }
    } finally {
      setSaving(null);
    }
  };

  const gradeThis = async () => {
    if (!rubric || !sourceText.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await apiRequest('grade', { content: sourceText, fileName: sourceName, rubric, profile: { age: user?.age ?? null, grade: user?.grade || 'Not provided' } });
      setGradeResult(data.result as GradeResult);
      setNotice('Grading is complete. Review the feedback and targeted hints below.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not grade this file.');
    } finally {
      setBusy(false);
    }
  };

  const sendChat = async (event: FormEvent) => {
    event.preventDefault();
    const question = chatInput.trim();
    if (!question || chatBusy) return;
    const history = [...chatMessages, { role: 'user' as const, content: question }];
    setChatMessages(history);
    setChatInput('');
    setChatBusy(true);
    setError('');
    try {
      const data = await apiRequest('ask', {
        messages: history.slice(-12),
        profile: { age: user?.age ?? null, grade: user?.grade || 'Not provided' },
      });
      setChatMessages(current => [...current, { role: 'assistant', content: String(data.answer || 'I can only help with study-related questions.') }]);
    } catch (e) {
      console.error('Ask AI request failed:', e, {
        endpoint: '/api/ai-assistant',
        action: 'ask',
        request: {
          messages: history.slice(-12),
          profile: { age: user?.age ?? null, grade: user?.grade || 'Not provided' },
        },
      });
      const errorMessage = e instanceof Error ? e.message : String(e);
      setChatMessages(current => [...current, { role: 'assistant', content: `Ask AI error: ${errorMessage || 'Unknown error. Check the browser console for details.'}` }]);
    } finally {
      setChatBusy(false);
    }
  };

  return (
    <main ref={assistantPageRef} className={`workspace-main mx-auto w-full space-y-6 px-5 py-8 md:px-8 ${isFullscreen ? 'fixed inset-0 z-[100] h-dvh max-w-none overflow-y-auto bg-background' : 'max-w-5xl'}`}>
      <header className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Flexus workspace</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">AI Assistant</h1>
          <p className="mt-1 text-sm text-muted-foreground">Review assignments, build a rubric, and get study support calibrated to your level.</p>
        </div>
        <button type="button" onClick={() => void toggleFullscreen()} aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} className="focus-ring inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground hover:bg-secondary">
          {isFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
        </button>
      </header>

      {(!user?.age || !user?.grade) && (
        <div className="rounded-lg border border-border bg-secondary/40 px-4 py-3 text-sm text-muted-foreground">
          Please set your age and grade in Settings so the AI can personalize grading for you.{' '}
          <Link href="/settings" className="font-medium text-foreground underline underline-offset-4 hover:opacity-80">Go to Settings</Link>
        </div>
      )}

      <section className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Grading</h2>
            <p className="mt-1 text-sm text-muted-foreground">Choose an assignment file to create a rubric and evaluate the work.</p>
          </div>
          <div className="text-right text-xs text-muted-foreground">{user?.age ? 'Age ' + user.age : 'Age not set'} · {user?.grade || 'Grade not set'}</div>
        </div>
        <div className="mt-5 rounded-lg border border-dashed border-border bg-background/70 p-5">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => fileInputRef.current?.click()} disabled={busy} className="focus-ring inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"><Upload size={16} /> Upload from computer</button>
            <button type="button" onClick={() => void loadLibrary()} disabled={busy || loadingLibrary} className="focus-ring inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-medium hover:bg-secondary disabled:opacity-50">{loadingLibrary ? <Loader2 className="animate-spin" size={16} /> : <FolderOpen size={16} />} Choose from Files</button>
            <input ref={fileInputRef} type="file" accept=".pdf,.docx,.txt,.md,.csv,.html,.rtf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/*" className="hidden" onChange={chooseUpload} />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Supported: PDF, Word (.docx), and text files, plus documents already saved in Flexus Files.</p>
          {sourceName && <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2.5"><div className="flex min-w-0 items-center gap-2 text-sm"><FileText size={16} className="shrink-0 text-muted-foreground" /><span className="truncate">{sourceName}</span><span className="shrink-0 text-xs text-muted-foreground">{sourceText.length.toLocaleString()} characters</span></div><button type="button" aria-label="Remove selected file" onClick={() => { setSourceText(''); setSourceName(''); setRubric(null); setGradeResult(null); }} className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"><X size={16} /></button></div>}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => void generateRubric()} disabled={!sourceText.trim() || busy} className="focus-ring h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Working…' : 'Generate Rubric'}</button>
          {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
        </div>
        {error && <p role="alert" className="mt-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

        {rubric && <div className="mt-6 border-t border-border pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h3 className="text-base font-semibold">{rubric.title}</h3><p className="mt-1 text-xs text-muted-foreground">{rubric.assignmentSummary}</p></div>
            <div className="text-sm font-medium tabular-nums">{rubric.totalPoints} points</div>
          </div>
          <div className="mt-4 space-y-3">
            {rubric.categories.map((category, index) => <article key={category.name + index} className="rounded-lg border border-border p-4">
              <div className="flex items-center justify-between gap-3"><h4 className="font-medium">{category.name}</h4><span className="text-xs text-muted-foreground">{category.weight}%</span></div>
              <p className="mt-1 text-sm text-muted-foreground">{category.description}</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{category.criteria.map((criterion, criterionIndex) => <li key={criterionIndex}>{criterion}</li>)}</ul>
            </article>)}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={() => void saveToFiles('rubric')} disabled={saving !== null} className="focus-ring inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-secondary disabled:opacity-50"><Save size={15} /> {saving === 'rubric' ? 'Saving…' : 'Save Rubric to Files'}</button>
            <button type="button" onClick={() => void gradeThis()} disabled={busy} className="focus-ring h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? 'Grading…' : 'Grade This'}</button>
          </div>
        </div>}

        {gradeResult && <div className="mt-6 border-t border-border pt-5">
          <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Overall result</p><div className="mt-1 flex items-baseline gap-2"><span className="text-3xl font-semibold tabular-nums">{gradeResult.score}%</span><span className="text-lg font-medium text-muted-foreground">{gradeResult.grade}</span></div></div><p className="max-w-xl text-sm text-muted-foreground">{gradeResult.summary}</p></div>
          <div className="mt-4 space-y-3">
            {gradeResult.categories.map((category, index) => <article key={category.name + index} className="rounded-lg border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-medium">{category.name}</h4><span className="text-sm font-semibold tabular-nums">{category.score}/{category.maxScore}</span></div>
              <p className="mt-2 text-sm text-muted-foreground">{category.feedback}</p>
              {category.status && <p className="mt-2 text-xs font-medium text-muted-foreground">Status: {category.status}</p>}
            </article>)}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg bg-secondary/40 p-4"><h4 className="text-sm font-semibold">Strengths</h4><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{gradeResult.strengths.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
            <div className="rounded-lg bg-secondary/40 p-4"><h4 className="text-sm font-semibold">Next steps</h4><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{gradeResult.nextSteps.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
          </div>
          {gradeResult.targetedHints?.length > 0 && <div className="mt-4 rounded-lg border border-primary/30 p-4"><h4 className="text-sm font-semibold">Targeted hints</h4><p className="mt-1 text-xs text-muted-foreground">Use these prompts to improve your work. They guide your next step without giving away a full answer.</p><ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{gradeResult.targetedHints.map((hint, index) => <li key={index}>{hint}</li>)}</ul></div>}
          <button type="button" onClick={() => void saveToFiles('grade')} disabled={saving !== null} className="focus-ring mt-4 inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-secondary disabled:opacity-50"><Save size={15} /> {saving === 'grade' ? 'Saving…' : 'Save Grading Result to Files'}</button>
        </div>}
      </section>

      <section className="flex min-h-[420px] flex-col rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <div className="flex items-center gap-3 border-b border-border pb-4"><div className="flex h-9 w-9 items-center justify-center rounded-lg bg-secondary"><MessageSquare size={18} /></div><div><h2 className="text-lg font-semibold">Ask AI</h2><p className="mt-0.5 text-xs text-muted-foreground">Study-related explanations, writing guidance, practice, and study strategies.</p></div></div>
        <div className="flex-1 space-y-4 overflow-y-auto py-5">
          {chatMessages.length === 0 && <p className="text-sm text-muted-foreground">Ask about a concept, get feedback on an essay plan, create practice questions, or build a study strategy.</p>}
          {chatMessages.map((message, index) => message.role === 'user' ? (
            <div key={index} className="ml-auto w-fit max-w-[85%] rounded-xl bg-primary px-4 py-3 text-[15px] leading-6 text-primary-foreground">
              <p className="whitespace-pre-wrap">{message.content}</p>
            </div>
          ) : (
            <article key={index} className="min-w-0">
              <AssistantMarkdown content={message.content} />
            </article>
          ))}
          {chatBusy && <p className="text-sm text-muted-foreground">Thinking…</p>}
        </div>
        <form onSubmit={sendChat} className="mt-2 flex items-end gap-2 border-t border-border pt-4">
          <textarea value={chatInput} onChange={event => setChatInput(event.target.value)} rows={2} placeholder="Ask a study-related question…" className="focus-ring min-h-11 flex-1 resize-y rounded-lg border border-input bg-background px-3 py-2.5 text-sm outline-none" />
          <button type="submit" disabled={!chatInput.trim() || chatBusy} aria-label="Send message" className="focus-ring inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground disabled:opacity-50"><Send size={17} /></button>
        </form>
      </section>

      {libraryOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setLibraryOpen(false); }}>
        <div role="dialog" aria-modal="true" aria-labelledby="assistant-files-title" className="max-h-[80vh] w-full max-w-xl overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
          <div className="flex items-center justify-between border-b border-border px-5 py-4"><div><h3 id="assistant-files-title" className="font-semibold">Choose from Files</h3><p className="mt-1 text-xs text-muted-foreground">Select a document to use for grading.</p></div><button type="button" onClick={() => setLibraryOpen(false)} aria-label="Close file picker" className="rounded-md p-2 hover:bg-secondary"><X size={17} /></button></div>
          <div className="max-h-[60vh] overflow-y-auto p-3">
            {libraryItems.length === 0 ? <p className="p-5 text-center text-sm text-muted-foreground">No supported files or documents were found.</p> : libraryItems.map(item => <button key={item.kind + item.id} type="button" onClick={() => void chooseLibraryItem(item)} disabled={busy} className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left hover:bg-secondary disabled:opacity-50"><FileText size={17} className="shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate text-sm">{item.name}</span><span className="text-xs text-muted-foreground">{item.kind === 'document' ? 'Flexus document' : 'File'}</span></button>)}
          </div>
        </div>
      </div>}
    </main>
  );
}
