import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, ChevronLeft, Circle, Eraser, LoaderCircle, MousePointer2, Pencil, Redo2, Save, Square, Type, Undo2 } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { getAccessToken, getStoredUser } from '@/lib/auth';
import '@excalidraw/excalidraw/index.css';

const Excalidraw = lazy(async () => {
  const module = await import('@excalidraw/excalidraw');
  return { default: module.Excalidraw };
});

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

type FileForAnnotation = {
  id: string;
  name: string;
  type: string;
};

type Scene = {
  elements: any[];
  appState: Record<string, any>;
  files: Record<string, any>;
};

type AnnotationRow = {
  id: string;
  file_id: string;
  owner_id: string;
  data: { pages?: Record<string, Scene> } | null;
};

const emptyScene = (): Scene => ({
  elements: [],
  appState: { viewBackgroundColor: 'transparent' },
  files: {},
});

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const supabaseAnon = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getAccessToken();
  if (!supabaseUrl || !supabaseAnon || !token) {
    throw new Error('You must be signed in to annotate files.');
  }
  const response = await fetch(supabaseUrl + path, {
    ...init,
    headers: {
      apikey: supabaseAnon,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const raw = await response.text();
  let data: any = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) {
    throw new Error(String(data?.message || data?.details || `Request failed (${response.status})`));
  }
  return data as T;
}

function isPdf(file: FileForAnnotation) {
  return file.type.toLowerCase().includes('pdf') || /\.pdf$/i.test(file.name);
}

function isImage(file: FileForAnnotation) {
  return file.type.toLowerCase().startsWith('image/') || /\.(png|jpe?g)$/i.test(file.name);
}

function isTextFile(file: FileForAnnotation) {
  const extension = file.name.split('.').pop()?.toLowerCase();
  return (file.type.toLowerCase().startsWith('text/') && extension !== 'csv') || ['txt', 'md', 'json', 'log'].includes(extension || '');
}
function fileExtension(file: FileForAnnotation) { return file.name.split('.').pop()?.toLowerCase() || ''; }

type RubricCategory = {
  name?: string;
  title?: string;
  category?: string;
  points?: number | string;
  pointWeight?: number | string;
  weight?: number | string;
  pointsPossible?: number | string;
  description?: string;
  criteria?: Array<string | { text?: string; criterion?: string; description?: string; name?: string; points?: number | string }>;
};

type RubricData = {
  title: string;
  categories: RubricCategory[];
  totalPoints: number | string;
  assignmentSummary?: string;
  summary?: string;
  assignmentDescription?: string;
  assignment?: string;
  description?: string;
};

function isRubricData(value: unknown): value is RubricData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.title === 'string'
    && candidate.title.trim().length > 0
    && Array.isArray(candidate.categories)
    && candidate.categories.every(category => Boolean(category) && typeof category === 'object' && !Array.isArray(category))
    && candidate.totalPoints !== undefined
    && candidate.totalPoints !== null;
}

function rubricCategoryName(category: RubricCategory, index: number) {
  return category.name || category.title || category.category || `Category ${index + 1}`;
}

function rubricCategoryPoints(category: RubricCategory) {
  return category.points ?? category.pointWeight ?? category.weight ?? category.pointsPossible;
}

function rubricCriterionText(criterion: string | { text?: string; criterion?: string; description?: string; name?: string } | null | undefined) {
  if (typeof criterion === 'string') return criterion;
  if (!criterion) return '';
  return criterion.text || criterion.criterion || criterion.description || criterion.name || '';
}
async function readZipEntriesFromUrl(src: string): Promise<Record<string, string>> {
  const response = await fetch(src);
  if (!response.ok) throw new Error('Could not load this Office document.');
  const bytes = new Uint8Array(await response.arrayBuffer());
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
    const dataStart = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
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
function parseOfficeXml(xml: string): Document {
  const parsed = new DOMParser().parseFromString(xml, 'application/xml');
  if (parsed.querySelector('parsererror')) throw new Error('This Office document contains invalid XML.');
  return parsed;
}

export default function FileAnnotationViewer({
  file,
  src,
  onBack,
  onSaved,
}: {
  file: FileForAnnotation;
  src: string;
  onBack: () => void;
  onSaved: (fileId: string) => void;
}) {
  const [annotationId, setAnnotationId] = useState<string | null>(null);
  const [pageScenes, setPageScenes] = useState<Record<string, Scene>>({});
  const scenesRef = useRef<Record<string, Scene>>({});
  const [pdfCanvases, setPdfCanvases] = useState<HTMLCanvasElement[]>([]);
  const [textContent, setTextContent] = useState('');
  const [rubricData, setRubricData] = useState<RubricData | null>(null);
  const [relatedNotebooks, setRelatedNotebooks] = useState<Array<{ id: string; title: string }>>([]);
  const [documentPages, setDocumentPages] = useState<string[]>([]);
  const [tableRows, setTableRows] = useState<string[][]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [textPageLoading, setTextPageLoading] = useState(false);
  const apisRef = useRef<Record<string, any>>({});
  const activeApiRef = useRef<any>(null);
  const [activePageKey, setActivePageKey] = useState('1');
  const [strokeColor, setStrokeColor] = useState('#1e1e1e');
  const [strokeWidth, setStrokeWidth] = useState(2);

  useEffect(() => {
    let active = true;
    setRelatedNotebooks([]);
    void api<Array<{ id: string; title: string }>>(
      '/rest/v1/documents?select=id,title&content->attrs->>sourceFileId=eq.' + encodeURIComponent(file.id) + '&limit=10',
    ).then(rows => { if (active && Array.isArray(rows)) setRelatedNotebooks(rows); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [file.id]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    void (async () => {
      try {
        const rows = await api<AnnotationRow[]>(
          `/rest/v1/annotations?select=id,file_id,owner_id,data&file_id=eq.${encodeURIComponent(file.id)}&limit=1`,
        );
        if (cancelled) return;
        const row = rows[0] || null;
        const savedPages = row?.data?.pages && typeof row.data.pages === 'object' ? row.data.pages : {};
        const normalized: Record<string, Scene> = {};
        Object.entries(savedPages).forEach(([key, scene]) => {
          if (scene && typeof scene === 'object') {
            normalized[key] = {
              elements: Array.isArray(scene.elements) ? scene.elements : [],
              appState: { ...(scene.appState || {}), viewBackgroundColor: 'transparent' },
              files: scene.files && typeof scene.files === 'object' ? scene.files : {},
            };
          }
        });
        scenesRef.current = normalized;
        setPageScenes(normalized);
        setAnnotationId(row?.id || null);
        setLoaded(true);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load annotations.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [file.id]);

  useEffect(() => {
    let cancelled = false;
    setPdfCanvases([]);
    if (!isPdf(file)) return;
    void (async () => {
      try {
        const pdf = await pdfjsLib.getDocument(src).promise;
        const rendered: HTMLCanvasElement[] = [];
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
          if (cancelled) return;
          const page = await pdf.getPage(pageNumber);
          const viewport = page.getViewport({ scale: 1.35 });
          const canvas = document.createElement('canvas');
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Could not create a PDF page canvas.');
          await page.render({ canvasContext: context, viewport }).promise;
          rendered.push(canvas);
        }
        if (!cancelled) setPdfCanvases(rendered);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not render this PDF.');
      }
    })();
    return () => { cancelled = true; };
  }, [file.id, file.name, file.type, src]);

  useEffect(() => {
    let cancelled = false;
    const extension = fileExtension(file);
    const supported = isTextFile(file) || ['docx', 'pptx', 'xlsx', 'csv'].includes(extension);
    setDocumentPages([]);
    setTableRows([]);
    setRubricData(null);
    if (!supported) { setTextContent(''); return; }
    setTextPageLoading(true);
    void (async () => {
      if (['docx', 'pptx', 'xlsx'].includes(extension)) {
        const entries = await readZipEntriesFromUrl(src);
        if (extension === 'docx') {
          const xml = entries['word/document.xml'];
          if (!xml) throw new Error('This Word document does not contain readable text.');
          const parsed = parseOfficeXml(xml);
          const paragraphs = Array.from(parsed.getElementsByTagName('w:p')).map(paragraph =>
            Array.from(paragraph.getElementsByTagName('w:t')).map(node => node.textContent || '').join('')
          );
          if (!cancelled) setTextContent(paragraphs.join('\n').slice(0, 120000));
        } else if (extension === 'pptx') {
          const slides = Object.keys(entries).filter(name => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
            .sort((a, b) => Number(a.match(/slide(\d+)/i)?.[1]) - Number(b.match(/slide(\d+)/i)?.[1]));
          const pages = slides.map((name, index) => {
            const parsed = parseOfficeXml(entries[name]);
            const lines = Array.from(parsed.getElementsByTagName('a:p')).map(paragraph =>
              Array.from(paragraph.getElementsByTagName('a:t')).map(node => node.textContent || '').join('')
            ).filter(Boolean);
            return 'Slide ' + (index + 1) + '\n' + lines.join('\n');
          });
          if (!pages.length) throw new Error('No readable slides were found in this PowerPoint file.');
          if (!cancelled) setDocumentPages(pages);
        } else {
          const shared = entries['xl/sharedStrings.xml']
            ? Array.from(parseOfficeXml(entries['xl/sharedStrings.xml']).getElementsByTagName('si')).map(item =>
              Array.from(item.getElementsByTagName('t')).map(node => node.textContent || '').join('')
            ) : [];
          const sheets = Object.keys(entries).filter(name => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
            .sort((a, b) => Number(a.match(/sheet(\d+)/i)?.[1]) - Number(b.match(/sheet(\d+)/i)?.[1]));
          const rows = sheets.flatMap(name => {
            const parsed = parseOfficeXml(entries[name]);
            return Array.from(parsed.getElementsByTagName('row')).map(row =>
              Array.from(row.getElementsByTagName('c')).map(cell => {
                const value = cell.getElementsByTagName('v')[0]?.textContent || '';
                return cell.getAttribute('t') === 's' ? (shared[Number(value)] || '') : value;
              })
            );
          });
          if (!cancelled) setTableRows(rows);
        }
      } else {
        const response = await fetch(src);
        if (!response.ok) throw new Error('Could not load the text file.');
        const raw = await response.text();
        let text = raw;
        if (extension === 'json') {
          const parsed = JSON.parse(raw);
          if (isRubricData(parsed)) setRubricData(parsed);
          text = JSON.stringify(parsed, null, 2);
        }
        if (extension === 'csv') {
          const rows = raw.split(/\r?\n/).filter(line => line.length).map(line => {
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
            return cells;
          });
          if (!cancelled) setTableRows(rows);
        } else if (!cancelled) setTextContent(text.slice(0, 120000));
      }
    })().catch(e => {
      if (!cancelled) setError(e instanceof Error ? e.message : 'Could not preview this file.');
    }).finally(() => {
      if (!cancelled) setTextPageLoading(false);
    });
    return () => { cancelled = true; };
  }, [file.id, file.name, file.type, src]);

  const handleChange = useCallback((pageKey: string, elements: readonly any[], appState: any, files: any) => {
    if (!loaded) return;
    const scene: Scene = {
      elements: elements as any[],
      appState: { viewBackgroundColor: 'transparent', gridSize: appState.gridSize ?? null },
      files: files || {},
    };
    scenesRef.current = { ...scenesRef.current, [pageKey]: scene };
  }, [loaded]);

  const save = async () => {
    if (!loaded) return;
    setSaving(true);
    setError('');
    try {
      const user = getStoredUser();
      if (!user?.id) throw new Error('You must be signed in to save annotations.');
      const payload = {
        file_id: file.id,
        owner_id: user.id,
        data: { version: 1, pages: scenesRef.current },
        updated_at: new Date().toISOString(),
      };
      if (annotationId) {
        await api(`/rest/v1/annotations?id=eq.${encodeURIComponent(annotationId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ data: payload.data, updated_at: payload.updated_at }),
          headers: { Prefer: 'return=minimal' },
        });
      } else {
        const created = await api<AnnotationRow[]>('/rest/v1/annotations?select=id', {
          method: 'POST',
          body: JSON.stringify(payload),
          headers: { Prefer: 'return=representation' },
        });
        if (!created[0]?.id) throw new Error('Annotation was saved without a returned record.');
        setAnnotationId(created[0].id);
      }
      onSaved(file.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save annotations.');
    } finally {
      setSaving(false);
    }
  };

  const setPageApi = useCallback((pageKey: string, api: any) => {
    if (api) apisRef.current[pageKey] = api;
    else delete apisRef.current[pageKey];
    if (activePageKey === pageKey) activeApiRef.current = api || null;
  }, [activePageKey]);

  const chooseTool = (type: string) => activeApiRef.current?.setActiveTool?.({ type });
  const applyStrokeColor = (color: string) => {
    setStrokeColor(color);
    activeApiRef.current?.updateScene?.({ appState: { currentItemStrokeColor: color } });
  };
  const applyStrokeWidth = (width: number) => {
    setStrokeWidth(width);
    activeApiRef.current?.updateScene?.({ appState: { currentItemStrokeWidth: width } });
  };
  const undo = () => activeApiRef.current?.history?.undo?.();
  const redo = () => activeApiRef.current?.history?.redo?.();

  const pdf = isPdf(file);
  const image = isImage(file);
  const textFile = isTextFile(file) || fileExtension(file) === 'docx';
  const slideFile = fileExtension(file) === 'pptx';
  const tableFile = fileExtension(file) === 'xlsx' || fileExtension(file) === 'csv';
  const pageCount = pdf ? pdfCanvases.length : slideFile ? documentPages.length : 1;

  const renderAnnotationLayer = (pageKey: string) => {
    const scene = pageScenes[pageKey] || emptyScene();
    const initialData = { elements: scene.elements, appState: { ...scene.appState, viewBackgroundColor: 'transparent' }, files: scene.files };
    return loaded ? (
      <div className="file-annotation-excalidraw" data-annotation-mode={String(editing)} data-page={pageKey}>
        <Suspense fallback={<div className="flex h-full items-center justify-center text-xs text-black/60">Loading drawing tools…</div>}>
          <Excalidraw key={pageKey} theme="light" initialData={initialData}
            excalidrawAPI={(api: any) => setPageApi(pageKey, api)}
            UIOptions={{
              canvasActions: {
                export: false,
                loadScene: false,
                saveToActiveFile: false,
                toggleTheme: false,
              },
              tools: { image: false },
            }}
            onChange={(elements, appState, files) => handleChange(pageKey, elements, appState, files)} />
        </Suspense>
      </div>
    ) : null;
  };

  return (
    <div className="fixed inset-0 z-[10001] flex h-[100dvh] w-[100vw] flex-col overflow-hidden bg-[#181818] text-white">
      <style>{`
        .file-annotation-excalidraw,
        .file-annotation-excalidraw .excalidraw,
        .file-annotation-excalidraw .App,
        .file-annotation-excalidraw .Island { background: transparent !important; }
        .file-annotation-excalidraw .excalidraw__canvas,
        .file-annotation-excalidraw canvas { background: transparent !important; }
        .file-annotation-excalidraw .layer-ui__wrapper,
        .file-annotation-excalidraw .App-toolbar,
        .file-annotation-excalidraw .undo-redo-buttons,
        .file-annotation-excalidraw .layer-ui__wrapper__top-right,
        .file-annotation-excalidraw .main-menu-trigger,
        .file-annotation-excalidraw .help-icon,
        .file-annotation-excalidraw .footer,
        .file-annotation-excalidraw .sidebar { display: none !important; }
        .file-annotation-page {
          position: relative; display: block; width: fit-content;
          max-width: calc(100vw - 120px); margin: 0 auto; overflow: visible;
          background: white; box-shadow: 0 8px 30px rgba(0,0,0,.35);
        }
        .file-annotation-page > img,
        .file-annotation-page > canvas,
        .file-annotation-page > pre {
          display: block; max-width: 100%; width: auto; height: auto;
        }
        .file-annotation-page > img { max-height: calc(100dvh - 150px); object-fit: contain; }
        .file-annotation-excalidraw { position: absolute; inset: 0; z-index: 2; pointer-events: all; }
        .file-annotation-excalidraw[data-annotation-mode="false"] { pointer-events: none; }
        .file-annotation-excalidraw .excalidraw,
        .file-annotation-excalidraw .App { width: 100%; height: 100%; background: transparent !important; }
        .file-annotation-pages {
          display: flex; flex-direction: column; align-items: stretch; gap: 20px;
          min-width: 0; padding: 20px 60px 40px; box-sizing: border-box;
        }
        .file-annotation-custom-toolbar, .file-annotation-history-toolbar {
          position: fixed; top: 50%; transform: translateY(-50%); z-index: 10030;
          display: flex; flex-direction: column; align-items: center; gap: 6px;
          padding: 7px; border: 1px solid rgba(255,255,255,.18); border-radius: 12px;
          background: #202020; box-shadow: 0 8px 28px rgba(0,0,0,.35);
        }
        .file-annotation-custom-toolbar { left: 0; }
        .file-annotation-history-toolbar { right: 0; }
        .file-annotation-tool-button {
          display: flex; align-items: center; justify-content: center;
          width: 38px; height: 38px; border-radius: 8px; color: #f4f4f5;
        }
        .file-annotation-tool-button:hover { background: rgba(255,255,255,.12); }
        .file-annotation-style-controls {
          display: flex; flex-direction: column; align-items: center; gap: 5px;
          border-top: 1px solid rgba(255,255,255,.18); margin-top: 4px; padding-top: 8px;
        }
        .file-annotation-color-picker {
          width: 30px; height: 30px; padding: 2px; border: 1px solid rgba(255,255,255,.35);
          border-radius: 7px; background: #303030; cursor: pointer;
        }
        .file-annotation-width-button {
          width: 34px; height: 28px; display: flex; align-items: center; justify-content: center;
          border-radius: 6px; color: #f4f4f5; font-size: 11px;
        }
        .file-annotation-width-button[aria-pressed="true"] { background: rgba(34,211,238,.28); outline: 1px solid #22d3ee; }
        @media (max-width: 640px) {
          .file-annotation-pages { padding-left: 60px; padding-right: 60px; }
          .file-annotation-page { max-width: calc(100vw - 120px); }
          .file-annotation-page > img { max-height: calc(100dvh - 150px); }
          .file-annotation-custom-toolbar, .file-annotation-history-toolbar { padding: 4px; gap: 3px; }
          .file-annotation-tool-button { width: 32px; height: 32px; }
        }
      `}</style>
      <header className="relative z-30 flex min-h-14 shrink-0 items-center gap-3 border-b border-white/10 bg-[#202020] px-3 py-2 sm:px-5">
        <button type="button" onClick={onBack} className="inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-2 text-sm hover:bg-white/10" aria-label="Back to Files"><ChevronLeft size={18}/> <span>Back to Files</span></button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{file.name}</p>
          <p className="text-[10px] text-white/55">{pdf ? `${pageCount} pages · scroll to navigate` : 'Annotation layer'}</p>
        </div>
        {relatedNotebooks.length > 0 && <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {relatedNotebooks.map(notebook => <button key={notebook.id} type="button" onClick={() => window.location.assign('/document/' + notebook.id)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 px-2.5 py-2 text-[11px] font-semibold text-white hover:bg-white/10"><BookOpen size={13}/> Open Notebook</button>)}
        </div>}
        <button type="button" onClick={() => setEditing(value => !value)} disabled={!loaded || loading} className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-white/20 px-3 py-2 text-xs font-semibold text-white hover:bg-white/10 disabled:opacity-50">{editing ? "Done editing" : "Edit annotations"}</button>
        <button type="button" onClick={() => void save()} disabled={!loaded || saving || loading || (pdf && pdfCanvases.length === 0)} className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-cyan-400 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50 sm:px-4">
          {saving ? <LoaderCircle size={15} className="animate-spin"/> : <Save size={15}/>} {saving ? 'Saving…' : 'Save Annotation'}
        </button>
      </header>
      <main
        className="relative min-h-0 flex-1 overflow-auto bg-[#303030] px-2 sm:px-4"
        onWheelCapture={(event) => {
          // Excalidraw captures wheel input over the transparent drawing layer.
          // Route vertical wheel movement to the PDF viewer so pages remain scrollable.
          if (event.deltaY !== 0) {
            event.currentTarget.scrollTop += event.deltaY;
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        {loading || (pdf && pdfCanvases.length === 0 && !error) || ((textFile || slideFile || tableFile) && textPageLoading) ? (
          <div className="flex min-h-full items-center justify-center gap-2 text-sm text-white/60"><LoaderCircle size={18} className="animate-spin"/> Loading file and annotations…</div>
        ) : error && !loaded ? (
          <div className="mx-auto mt-10 max-w-xl rounded-xl border border-red-300/20 bg-red-950/40 p-5 text-sm text-red-100">{error}</div>
        ) : (
          <div className="file-annotation-pages">
            {slideFile && documentPages.map((page, index) => {
              const pageKey = String(index + 1);
              return <section key={pageKey} className="file-annotation-page" onPointerEnter={() => { setActivePageKey(pageKey); activeApiRef.current = apisRef.current[pageKey] || null; }}>
                <pre className="m-0 min-h-[360px] w-[min(900px,calc(100vw-120px))] whitespace-pre-wrap break-words p-8 font-mono text-sm text-black">{page}</pre>
                {renderAnnotationLayer(pageKey)}
              </section>;
            })}
            {pdf && pdfCanvases.map((canvas, index) => {
              const pageKey = String(index + 1);
              return <section key={pageKey} className="file-annotation-page" onPointerEnter={() => { setActivePageKey(pageKey); activeApiRef.current = apisRef.current[pageKey] || null; }}>
                <canvas aria-label={`${file.name} page ${index + 1}`} width={canvas.width} height={canvas.height}
                  ref={node => { if (!node) return; const context = node.getContext('2d'); if (context) context.drawImage(canvas, 0, 0); }} />
                {renderAnnotationLayer(pageKey)}
              </section>;
            })}
            {image && <section className="file-annotation-page" onPointerEnter={() => { setActivePageKey('1'); activeApiRef.current = apisRef.current['1'] || null; }}><img src={src} alt={file.name}/>{renderAnnotationLayer('1')}</section>}
            {tableFile && <section className="file-annotation-page" onPointerEnter={() => { setActivePageKey('1'); activeApiRef.current = apisRef.current['1'] || null; }}>
              <div className="max-h-[calc(100dvh-180px)] w-[min(1100px,calc(100vw-120px))] overflow-auto p-4 text-black"><table className="w-full border-collapse text-left text-xs"><tbody>{tableRows.map((row, rowIndex) => <tr key={rowIndex} className={rowIndex === 0 ? 'font-semibold' : ''}>{row.map((cell, cellIndex) => <td key={cellIndex} className="border border-zinc-300 px-3 py-2">{cell}</td>)}</tr>)}</tbody></table></div>
              {renderAnnotationLayer('1')}
            </section>}
            {rubricData && <section className="file-annotation-page" onPointerEnter={() => { setActivePageKey('1'); activeApiRef.current = apisRef.current['1'] || null; }}>
              <article className="min-h-[360px] w-[min(900px,calc(100vw-120px))] space-y-6 bg-background p-6 text-foreground sm:p-10">
                <header className="border-b border-border pb-5">
                  <p className="text-xs font-semibold uppercase tracking-[.16em] text-primary">Assessment rubric</p>
                  <h1 className="mt-2 font-serif text-3xl font-semibold tracking-tight">{rubricData.title}</h1>
                  {(rubricData.assignmentSummary || rubricData.summary || rubricData.assignmentDescription || rubricData.assignment || rubricData.description) && (
                    <p className="mt-3 max-w-3xl text-sm leading-6 text-muted-foreground">
                      {rubricData.assignmentSummary || rubricData.summary || rubricData.assignmentDescription || rubricData.assignment || rubricData.description}
                    </p>
                  )}
                  <div className="mt-5 inline-flex items-baseline gap-2 rounded-lg border border-primary/20 bg-primary/10 px-4 py-2.5">
                    <span className="text-xs font-medium text-muted-foreground">Total points</span>
                    <span className="text-2xl font-semibold tabular-nums text-primary">{rubricData.totalPoints}</span>
                  </div>
                </header>
                <div className="space-y-4">
                  {rubricData.categories.map((category, index) => {
                    const points = rubricCategoryPoints(category);
                    const criteria = Array.isArray(category.criteria) ? category.criteria : [];
                    return (
                      <section key={index} className="rounded-xl border border-border bg-card p-5 shadow-sm">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h2 className="text-lg font-semibold">{rubricCategoryName(category, index)}</h2>
                          {points !== undefined && points !== null && <span className="rounded-full bg-secondary px-3 py-1 text-sm font-semibold tabular-nums text-foreground">{points} pts</span>}
                        </div>
                        {category.description && <p className="mt-2 text-sm leading-6 text-muted-foreground">{category.description}</p>}
                        {criteria.length > 0 && (
                          <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-6 text-foreground marker:text-primary">
                            {criteria.map((criterion, criterionIndex) => {
                              const text = rubricCriterionText(criterion);
                              if (!text) return null;
                              const criterionPoints = criterion && typeof criterion === 'object' ? criterion.points : undefined;
                              return <li key={criterionIndex}>{text}{criterionPoints !== undefined && <span className="ml-2 text-xs font-medium text-muted-foreground">({criterionPoints} pts)</span>}</li>;
                            })}
                          </ul>
                        )}
                      </section>
                    );
                  })}
                </div>
              </article>
              {renderAnnotationLayer('1')}
            </section>}
            {textFile && !rubricData && <section className="file-annotation-page" onPointerEnter={() => { setActivePageKey('1'); activeApiRef.current = apisRef.current['1'] || null; }}><pre className="m-0 w-full whitespace-pre-wrap break-words p-8 font-mono text-sm text-black">{textContent}</pre>{renderAnnotationLayer('1')}</section>}
            {!pdf && !image && !textFile && !slideFile && !tableFile && <section className="file-annotation-page" onPointerEnter={() => { setActivePageKey('1'); activeApiRef.current = apisRef.current['1'] || null; }}>
              <div className="flex min-h-[360px] w-[min(900px,calc(100vw-120px))] items-center justify-center bg-white p-8 text-center text-sm text-zinc-700">
                <div><p className="font-semibold">{file.name}</p><p className="mt-2">Preview not available for this file type</p></div>
              </div>
              {renderAnnotationLayer('1')}
            </section>}
          </div>
        )}
      </main>
      {editing && loaded && !(loading || (pdf && pdfCanvases.length === 0 && !error) || ((textFile || slideFile || tableFile) && textPageLoading)) && (
        <>
          <nav aria-label="Annotation tools" className="file-annotation-custom-toolbar">
            <button type="button" title="Select" aria-label="Select" className="file-annotation-tool-button" onClick={() => chooseTool('selection')}><MousePointer2 size={19}/></button>
            <button type="button" title="Pen / Draw" aria-label="Pen / Draw" className="file-annotation-tool-button" onClick={() => chooseTool('freedraw')}><Pencil size={19}/></button>
            <button type="button" title="Rectangle" aria-label="Rectangle" className="file-annotation-tool-button" onClick={() => chooseTool('rectangle')}><Square size={19}/></button>
            <button type="button" title="Circle" aria-label="Circle" className="file-annotation-tool-button" onClick={() => chooseTool('ellipse')}><Circle size={19}/></button>
            <button type="button" title="Arrow" aria-label="Arrow" className="file-annotation-tool-button" onClick={() => chooseTool('arrow')}><ArrowUpRight size={19}/></button>
            <button type="button" title="Text" aria-label="Text" className="file-annotation-tool-button" onClick={() => chooseTool('text')}><Type size={19}/></button>
            <button type="button" title="Eraser" aria-label="Eraser" className="file-annotation-tool-button" onClick={() => chooseTool('eraser')}><Eraser size={19}/></button>
            <div className="file-annotation-style-controls" aria-label="Drawing style">
              <label title="Stroke color" className="flex flex-col items-center gap-1 text-[9px] text-white/70">
                Color
                <input
                  type="color"
                  aria-label="Stroke color"
                  className="file-annotation-color-picker"
                  value={strokeColor}
                  onChange={(event) => applyStrokeColor(event.target.value)}
                />
              </label>
              <span className="text-[9px] text-white/70">Thickness</span>
              {[1, 2, 4].map((width) => (
                <button
                  key={width}
                  type="button"
                  title={width === 1 ? 'Thin stroke' : width === 2 ? 'Medium stroke' : 'Thick stroke'}
                  aria-label={width === 1 ? 'Thin stroke' : width === 2 ? 'Medium stroke' : 'Thick stroke'}
                  aria-pressed={strokeWidth === width}
                  className="file-annotation-width-button"
                  onClick={() => applyStrokeWidth(width)}
                >
                  <span style={{ display: 'block', width: 20, height: width, borderRadius: 4, background: 'currentColor' }} />
                </button>
              ))}
            </div>
          </nav>
          <nav aria-label="Undo and redo" className="file-annotation-history-toolbar">
            <button type="button" title="Undo" aria-label="Undo" className="file-annotation-tool-button" onClick={undo}><Undo2 size={19}/></button>
            <button type="button" title="Redo" aria-label="Redo" className="file-annotation-tool-button" onClick={redo}><Redo2 size={19}/></button>
          </nav>
        </>
      )}
      {error && loaded && <div role="alert" className="relative z-30 shrink-0 border-t border-red-300/20 bg-red-950/50 px-4 py-2 text-xs text-red-100">{error}</div>}
    </div>
  );
}
