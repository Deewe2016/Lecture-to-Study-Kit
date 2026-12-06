import { useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  ChevronRight, ChevronLeft, Check, Clock3, RotateCcw, Download, File, FileArchive, FileAudio, FileImage, FileText,
  FileVideo, Folder, FolderOpen, Grid2X2, List, MoreHorizontal, Pencil, Pin, Move,
  Plus, Search, Share2, Trash2, UploadCloud, X, ZoomIn, ZoomOut, BookOpen, FilePlus2, ChevronDown
} from 'lucide-react';
import { authenticatedFetch, getAccessToken, getStoredUser, refreshAccessToken, redirectToLogin } from '@/lib/auth';
import FileAnnotationViewer from '@/components/file-annotation';

type FolderRow = { id: string; name: string; parent_folder_id: string | null; owner_id: string; created_at: string };
type FileRow = { id: string; name: string; folder_id: string | null; owner_id: string; storage_path: string; size: number; type: string; created_at: string };
type ShareRow = { id: string; file_id: string | null; folder_id: string | null; shared_with_user_id: string; shared_by_user_id: string; created_at: string };
type DocumentRow = { id: string; title: string; content: any; owner_id: string; folder_id: string | null; created_at: string; updated_at: string };
type DocumentShareRow = { id: string; document_id: string; shared_with_user_id: string; shared_by_user_id: string; created_at: string };
type WhiteboardRow = { id: string; title: string; content: any; owner_id: string; folder_id: string | null; created_at: string; updated_at: string };
type WhiteboardShareRow = { id: string; whiteboard_id: string; shared_with_user_id: string; shared_by_user_id: string; created_at: string };
type AnnotationListRow = { file_id: string; owner_id: string };
type UserRow = { id: string; email: string; display_name: string };

const url = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
const KIT_STORAGE = 'lecture-study-kits';
const AUTH_RETRY_DELAY_MS = 1000;
const AUTH_RETRY_ATTEMPTS = 3;
const AUTH_RETRY_MESSAGE = 'Having trouble connecting — your files are safe. Refreshing...';

type LocalKit = {
  id: string;
  title: string;
  courseLabel?: string;
  chapters?: unknown[];
  flashcards?: unknown[];
  createdAt?: string;
};

type Progress = {
  reviewed: string[];
  completedTasks: string[];
  answers: Record<string, number>;
};
type ViewerKit = {
  title: string;
  chapters: any[];
  flashcards: any[];
  questions: any[];
  reviewPlan: any[];
};
type GenerationKind = 'flashcards' | 'quiz' | 'studyPlan';
type GenerationResult = {
  flashcards: any[];
  questions: any[];
  reviewPlan: any[];
  chapters: any[];
};
type GenerationJob = {
  cardId: string;
  fileName: string;
  kind: GenerationKind;
  status: 'generating' | 'ready' | 'error';
  progress: number;
  result?: GenerationResult;
  error?: string;
};
type GeneratedPanel = {
  fileName: string;
  kind: GenerationKind;
  result: GenerationResult;
};

function ReviewPlan({
  kit,
  progress,
  update,
}: {
  kit: ViewerKit;
  progress: Progress;
  update: (
    patch: Partial<Progress>,
  ) => void;
}) {
  const toggle = (
    task: string,
  ) =>
    update({
      completedTasks:
        progress.completedTasks.includes(
          task,
        )
          ? progress.completedTasks.filter(
              (t) => t !== task,
            )
          : [
              ...progress.completedTasks,
              task,
            ],
    });

  const done =
    progress.completedTasks.length;

  return (
    <div className="max-w-4xl">
      <div className="flex items-end justify-between">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[.2em] text-primary">
            A week that compounds
          </p>

          <h2 className="mt-3 font-serif text-3xl tracking-[-.03em]">
            Seven gentle steps.
          </h2>

          <p className="mt-2 text-sm text-muted-foreground">
            Short sessions, spaced just
            enough to make the ideas stick.
          </p>
        </div>

        <span className="font-mono text-xs text-muted-foreground">
          {done}/
          {kit.reviewPlan.flatMap(
            (d) => d.tasks,
          ).length}{' '}
          tasks
        </span>
      </div>

      <div className="mt-8 space-y-3">
        {kit.reviewPlan.map(
          (day) => (
            <div
              key={day.day}
              className={`rounded-xl border p-5 transition-colors ${
                day.day === 1
                  ? 'border-primary/40 bg-primary/[.05]'
                  : 'border-border bg-card'
              }`}
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <div className="flex items-center gap-3 sm:w-44">
                  <span
                    className={`flex h-9 w-9 items-center justify-center rounded-full font-mono text-xs ${
                      day.day === 1
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-secondary text-muted-foreground'
                    }`}
                  >
                    {String(
                      day.day,
                    ).padStart(2, '0')}
                  </span>

                  <div>
                    <p className="text-[11px] text-muted-foreground">
                      {day.label}
                    </p>

                    <p className="text-sm font-semibold">
                      {day.focus}
                    </p>
                  </div>
                </div>

                <div className="flex-1 space-y-2">
                  {day.tasks.map(
                    (task) => (
                      <label
                        key={task}
                        className="flex cursor-pointer items-start gap-3 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={progress.completedTasks.includes(
                            task,
                          )}
                          onChange={() =>
                            toggle(
                              task,
                            )
                          }
                          className="peer sr-only"
                          data-testid={`checkbox-task-${day.day}-${task.slice(0, 8)}`}
                        />

                        <span
                          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                            progress.completedTasks.includes(
                              task,
                            )
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-muted-foreground/50'
                          }`}
                        >
                          {progress.completedTasks.includes(
                            task,
                          ) && (
                            <Check
                              size={
                                11
                              }
                            />
                          )}
                        </span>

                        <span
                          className={
                            progress.completedTasks.includes(
                              task,
                            )
                              ? 'text-muted-foreground line-through'
                              : 'text-foreground'
                          }
                        >
                          {task}
                        </span>
                      </label>
                    ),
                  )}
                </div>

                <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Clock3 size={13} />
                  {day.minutes} min
                </span>
              </div>
            </div>
          ),
        )}
      </div>
    </div>
  );
}

function Flashcards({
  kit,
  progress,
  update,
}: {
  kit: ViewerKit;
  progress: Progress;
  update: (
    patch: Partial<Progress>,
  ) => void;
}) {
  const [index, setIndex] =
    useState(0);

  const [revealed, setRevealed] =
    useState(false);

  const card =
    kit.flashcards[index];

  const reviewed =
    progress.reviewed.includes(
      card.id,
    );

  const move = (
    direction: number,
  ) => {
    setRevealed(false);

    setIndex(
      (index +
        direction +
        kit.flashcards.length) %
        kit.flashcards.length,
    );
  };

  const mark = () => {
    if (!reviewed) {
      update({
        reviewed: [
          ...progress.reviewed,
          card.id,
        ],
      });
    }

    setRevealed(true);
  };

  return (
    <div className="mx-auto max-w-3xl">
      <div className="flex items-end justify-between">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[.2em] text-primary">
            Single-focus mode
          </p>

          <h2 className="mt-3 font-serif text-3xl tracking-[-.03em]">
            One card at a time.
          </h2>
        </div>

        <span className="font-mono text-xs text-muted-foreground">
          {index + 1} /{' '}
          {kit.flashcards.length}
        </span>
      </div>

      <div className="mt-8 paper-surface relative min-h-[310px] rounded-2xl p-7 shadow-lg sm:p-12">
        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-[.18em] text-slate-500">
          <span>Flashcard</span>

          <span>
            {reviewed
              ? 'Reviewed'
              : 'In progress'}
          </span>
        </div>

        <div className="flex min-h-[205px] flex-col justify-center">
          <p className="font-serif text-3xl leading-snug tracking-[-.03em] sm:text-4xl">
            {revealed
              ? card.back
              : card.front}
          </p>

          {!revealed &&
            card.hint && (
              <p className="mt-5 text-xs italic text-slate-500">
                Hint: {card.hint}
              </p>
            )}

          {revealed && (
            <p className="mt-5 text-[10px] font-semibold uppercase tracking-[.15em] text-indigo-700">
              Answer
            </p>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-900/10 pt-5">
          <button
            onClick={() =>
              setRevealed(
                !revealed,
              )
            }
            className="focus-ring flex items-center gap-2 text-xs font-semibold text-indigo-700"
            data-testid="button-reveal-card"
          >
            <RotateCcw
              size={14}
            />

            {revealed
              ? 'Hide answer'
              : 'Reveal answer'}
          </button>

          <span className="text-[10px] text-slate-500">
            {
              kit.chapters.find(
                (c) =>
                  c.id ===
                  card.chapterId,
              )?.title
            }
          </span>
        </div>
      </div>

      <div className="mt-5 flex items-center justify-center gap-3">
        <button
          onClick={() =>
            move(-1)
          }
          className="focus-ring flex h-10 w-10 items-center justify-center rounded-full border border-border hover:bg-secondary"
          aria-label="Previous card"
          data-testid="button-previous-card"
        >
          <ChevronLeft
            size={17}
          />
        </button>

        <button
          onClick={mark}
          className={`focus-ring h-10 rounded-lg px-5 text-xs font-semibold ${
            reviewed
              ? 'border border-border bg-secondary'
              : 'bg-primary text-primary-foreground'
          }`}
          data-testid="button-mark-card"
        >
          {reviewed
            ? 'Reviewed'
            : 'Mark as reviewed'}
        </button>

        <button
          onClick={() =>
            move(1)
          }
          className="focus-ring flex h-10 w-10 items-center justify-center rounded-full border border-border hover:bg-secondary"
          aria-label="Next card"
          data-testid="button-next-card"
        >
          <ChevronRight
            size={17}
          />
        </button>
      </div>

      <p className="mt-6 text-center text-xs text-muted-foreground">
        Use the arrow keys or buttons
        to move through the deck.
      </p>
    </div>
  );
}

function PracticeExam({
  kit,
  progress,
  update,
}: {
  kit: ViewerKit;
  progress: Progress;
  update: (
    patch: Partial<Progress>,
  ) => void;
}) {
  const [index, setIndex] =
    useState(0);

  const [
    submitted,
    setSubmitted,
  ] = useState(false);

  const question =
    kit.questions[index];

  const selected =
    progress.answers[
      question.id
    ];

  const score =
    kit.questions.filter(
      (q) =>
        progress.answers[
          q.id
        ] === q.answer,
    ).length;

  const choose = (
    option: number,
  ) => {
    if (!submitted) {
      update({
        answers: {
          ...progress.answers,
          [question.id]:
            option,
        },
      });
    }
  };

  const next = () => {
    setSubmitted(false);

    setIndex(
      (index + 1) %
        kit.questions.length,
    );
  };

  return (
    <div className="mx-auto max-w-3xl">
      <div className="flex items-end justify-between">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[.2em] text-primary">
            Closed-book practice
          </p>

          <h2 className="mt-3 font-serif text-3xl tracking-[-.03em]">
            See what stayed.
          </h2>
        </div>

        <span className="rounded-full border border-border px-3 py-1.5 font-mono text-[10px] text-muted-foreground">
          Score {score}/
          {kit.questions.length}
        </span>
      </div>

      <div className="mt-8 rounded-2xl border border-border bg-card p-6 sm:p-9">
        <div className="flex items-center justify-between">
          <span className="font-mono text-xs text-primary">
            Question {index + 1}{' '}
            of {kit.questions.length}
          </span>

          <span className="text-[10px] uppercase tracking-[.14em] text-muted-foreground">
            {question.difficulty}
          </span>
        </div>

        <h3 className="mt-8 font-serif text-2xl leading-snug tracking-[-.025em] sm:text-3xl">
          {question.prompt}
        </h3>

        <div className="mt-8 space-y-2.5">
          {question.options.map(
            (option, i) => (
              <button
                key={option}
                onClick={() =>
                  choose(i)
                }
                className={`focus-ring flex w-full items-center gap-3 rounded-lg border p-3.5 text-left text-sm transition-colors ${
                  selected === i
                    ? submitted
                      ? i ===
                        question.answer
                        ? 'border-emerald-400/60 bg-emerald-400/10'
                        : 'border-red-300/50 bg-red-300/10'
                      : 'border-primary bg-primary/10'
                    : 'border-border hover:bg-secondary'
                }`}
                data-testid={`button-answer-${question.id}-${i}`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-mono text-[10px] ${
                    selected === i
                      ? 'border-primary text-primary'
                      : 'border-muted-foreground/40 text-muted-foreground'
                  }`}
                >
                  {String.fromCharCode(
                    65 + i,
                  )}
                </span>

                {option}

                {submitted &&
                  i ===
                    question.answer && (
                    <Check
                      size={15}
                      className="ml-auto text-emerald-300"
                    />
                  )}
              </button>
            ),
          )}
        </div>

        {submitted && (
          <div className="mt-6 rounded-lg border border-primary/20 bg-primary/[.06] p-4 text-sm leading-6 text-muted-foreground">
            <span className="font-semibold text-foreground">
              Why:
            </span>{' '}
            {question.explanation}
          </div>
        )}

        <div className="mt-7 flex justify-between border-t border-border pt-5">
          <button
            onClick={() => {
              setSubmitted(
                false,
              );

              setIndex(
                (index -
                  1 +
                  kit.questions
                    .length) %
                  kit.questions
                    .length,
              );
            }}
            className="focus-ring flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"
            data-testid="button-previous-question"
          >
            <ChevronLeft
              size={15}
            />
            Previous
          </button>

          {submitted ? (
            <button
              onClick={next}
              className="focus-ring flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground"
              data-testid="button-next-question"
            >
              Next question
              <ChevronRight
                size={14}
              />
            </button>
          ) : (
            <button
              disabled={
                selected ===
                undefined
              }
              onClick={() =>
                setSubmitted(
                  true,
                )
              }
              className="focus-ring flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-40"
              data-testid="button-check-answer"
            >
              Check answer
              <Check
                size={14}
              />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function GeneratedStudyKitView({ result, kind }: { result: GenerationResult; kind: GenerationKind }) {
  const [progress, setProgress] = useState<Progress>({ reviewed: [], completedTasks: [], answers: {} });
  const update = (patch: Partial<Progress>) => setProgress((current) => ({ ...current, ...patch }));
  const kit: ViewerKit = {
    title: 'Generated study kit',
    chapters: result.chapters || [],
    flashcards: (result.flashcards || []).map((card, index) => ({ ...card, id: card.id || `flashcard-${index}` })),
    questions: (result.questions || []).map((question, index) => ({ ...question, id: question.id || `question-${index}` })),
    reviewPlan: result.reviewPlan || [],
  };

  if (kind === 'flashcards') return <Flashcards kit={kit} progress={progress} update={update} />;
  if (kind === 'quiz') return <PracticeExam kit={kit} progress={progress} update={update} />;
  return <ReviewPlan kit={kit} progress={progress} update={update} />;
}

function extractDocumentText(value: unknown): string {
  if (typeof value === 'string') {
    try {
      return extractDocumentText(JSON.parse(value));
    } catch {
      return value;
    }
  }
  if (Array.isArray(value)) return value.map(extractDocumentText).filter(Boolean).join('\n');
  if (!value || typeof value !== 'object') return '';

  const node = value as Record<string, any>;
  if (Array.isArray(node.ops)) {
    return node.ops.map((op: any) => typeof op?.insert === 'string' ? op.insert : extractDocumentText(op?.insert)).join('');
  }
  if (typeof node.text === 'string') return node.text;
  const children = Array.isArray(node.content)
    ? node.content.map(extractDocumentText).filter(Boolean).join(' ')
    : '';
  return /^(doc|paragraph|heading|blockquote|listItem|bulletList|orderedList|codeBlock|tableRow)$/i.test(String(node.type || ''))
    ? children + '\n'
    : children;
}

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

function readLocalKits(): LocalKit[] {
  try {
    const raw = localStorage.getItem(KIT_STORAGE);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((kit) => kit?.id && kit?.title) : [];
  } catch {
    return [];
  }
}

function isStudyKitsFolder(folder: FolderRow, rootId?: string) {
  return folder.name === 'Study Kits' && folder.parent_folder_id === rootId;
}

function isJwtError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || '');
  return /jwt|token|issued at future|not valid yet|unauthori[sz]ed|401|clock skew/i.test(message);
}

async function waitForJwtClockSkew(token: string) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (typeof payload.iat !== 'number') return;
    const futureBy = payload.iat * 1000 - Date.now();
    if (futureBy > 0 && futureBy <= 60_000) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, Math.min(AUTH_RETRY_DELAY_MS, futureBy)));
    }
  } catch {}
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!url || !anon) throw new Error('Files storage is not configured.');

  const send = async (token: string) => {
    await waitForJwtClockSkew(token);
    const response = await fetch(`${url}${path}`, {
      ...init,
      headers: {
        apikey: anon,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
    });
    const body = await response.text();
    let data: unknown = null;
    try { data = body ? JSON.parse(body) : null; } catch { data = body; }
    const message = typeof data === 'object' && data
      ? String((data as any).message || (data as any).details || (data as any).hint || `Request failed (${response.status})`)
      : `Request failed (${response.status})`;
    return { response, data, message };
  };

  let token = getAccessToken();
  if (!token) {
    await redirectToLogin();
    throw new Error('Your session expired. Please log in again.');
  }

  let result = await send(token);
  const expired = (value: typeof result) => value.response.status === 401 || /jwt expired/i.test(value.message);

  if (!result.response.ok && expired(result)) {
    token = await refreshAccessToken() || '';
    if (!token) {
      await redirectToLogin();
      throw new Error('Your session expired. Please log in again.');
    }
    result = await send(token);
    if (!result.response.ok && expired(result)) {
      await redirectToLogin();
      throw new Error('Your session expired. Please log in again.');
    }
  }

  if (!result.response.ok) {
    const error = new Error(result.message);
    if (isJwtError(error)) {
      await redirectToLogin();
      throw new Error('Your session expired. Please log in again.');
    }
    throw error;
  }
  return result.data as T;
}

function formatBytes(bytes: number) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i ? 1 : 0)} ${units[i]}`;
}
function formatDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
function isGradeReport(file: Pick<FileRow, 'type'>) {
  return file.type.toLowerCase().startsWith('application/vnd.flexus.grade-report+json');
}
function gradeReportMetadata(type: string) {
  return Object.fromEntries(type.split(';').slice(1).map(part => {
    const separator = part.indexOf('=');
    return separator > 0 ? [part.slice(0, separator), decodeURIComponent(part.slice(separator + 1))] : [part, ''];
  }));
}
function iconFor(type: string, name = '') {
  const t = type.toLowerCase();
  if (t.includes('pdf') || /\.pdf$/i.test(name)) return FileText;
  if (t.startsWith('image/')) return FileImage;
  if (t.startsWith('video/')) return FileVideo;
  if (t.startsWith('audio/')) return FileAudio;
  if (t.includes('zip') || t.includes('archive') || /\.(zip|rar|7z|tar|gz)$/i.test(name)) return FileArchive;
  if (t.includes('word') || t.includes('text') || /\.(doc|docx|txt|md)$/i.test(name)) return FileText;
  return File;
}
function safeName(name: string) {
  return name.replace(/[^a-zA-Z0-9._-]+/g, '_');
}


function PdfPreview({ src, name, onRefreshSignedUrl }: { src: string; name: string; onRefreshSignedUrl: () => Promise<string> }) {
  const [canvases, setCanvases] = useState<HTMLCanvasElement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(1);
  const refreshSignedUrlRef = useRef(onRefreshSignedUrl);
  refreshSignedUrlRef.current = onRefreshSignedUrl;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    void (async () => {
      try {
        const pdf = await pdfjsLib.getDocument(src).promise;
        const rendered: HTMLCanvasElement[] = [];
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
          if (cancelled) return;
          const page = await pdf.getPage(pageNumber);
          const viewport = page.getViewport({ scale: 1.35 });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Could not create a PDF canvas.');
          await page.render({ canvasContext: context, viewport }).promise;
          rendered.push(canvas);
        }
        if (!cancelled) setCanvases(rendered);
      } catch (e) {
        if (cancelled) return;
        const message = e instanceof Error ? e.message : 'Could not render this PDF.';
        if (message.includes('400')) {
          try {
            await refreshSignedUrlRef.current();
            // The refreshed src restarts this effect and retries the PDF load.
            return;
          } catch (refreshError) {
            if (!cancelled) setError(refreshError instanceof Error ? refreshError.message : message);
          }
        } else {
          setError(message);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [src]);

  if (loading) return <div className="flex min-h-[70vh] items-center justify-center text-sm text-muted-foreground">Rendering PDF…</div>;
  if (error) return <div className="flex min-h-[70vh] items-center justify-center text-sm text-red-200">{error}</div>;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-center gap-2 border-b border-border bg-card px-4 py-2">
        <button onClick={() => setZoom((z) => Math.max(0.6, z - 0.15))} className="rounded-md p-2 hover:bg-secondary" aria-label="Zoom out"><ZoomOut size={16}/></button>
        <span className="w-14 text-center text-xs text-muted-foreground">{Math.round(zoom * 100)}%</span>
        <button onClick={() => setZoom((z) => Math.min(2.5, z + 0.15))} className="rounded-md p-2 hover:bg-secondary" aria-label="Zoom in"><ZoomIn size={16}/></button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-zinc-900 p-5">
        <div className="mx-auto flex w-fit flex-col gap-5" style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}>
          {canvases.map((canvas, index) => (
            <div key={index} className="bg-white shadow-2xl">
              <canvas
                aria-label={`${name} page ${index + 1}`}
                width={canvas.width}
                height={canvas.height}
                ref={(node) => {
                  if (!node) return;
                  const context = node.getContext('2d');
                  if (context) context.drawImage(canvas, 0, 0);
                }}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function FileViewer({ file, src, onClose, onAnnotationSaved }: { file: FileRow; src: string; onClose: () => void; onAnnotationSaved: (fileId: string) => void }) {
  const extension = file.name.split('.').pop()?.toLowerCase() || '';
  const isPdf = file.type.includes('pdf') || extension === 'pdf';
  const isImage = file.type.startsWith('image/') || ['png', 'jpg', 'jpeg'].includes(extension);
  const isText = file.type.startsWith('text/') || ['txt', 'md', 'csv', 'json'].includes(extension);
  const isOfficeDocument = ['docx', 'pptx', 'xlsx'].includes(extension);
  const isVideo = file.type.startsWith('video/') || extension === 'mp4';

  if (isPdf || isImage || isText || isOfficeDocument) {
    return <FileAnnotationViewer file={file} src={src} onBack={onClose} onSaved={onAnnotationSaved} />;
  }

  return (
    <div className="fixed inset-0 z-[9999] flex h-[100dvh] w-[100vw] flex-col bg-background text-foreground">
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-border bg-card px-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{file.name}</p>
          <p className="text-[10px] text-muted-foreground">{formatBytes(Number(file.size))}</p>
        </div>
        <button onClick={onClose} className="rounded-lg p-2.5 hover:bg-secondary" aria-label="Close full screen viewer"><X size={20}/></button>
      </div>
      <div className="min-h-0 flex-1">
        {isVideo ? (
          <div className="flex h-full items-center justify-center bg-black p-5">
            <video src={src} controls playsInline className="max-h-full max-w-full" />
          </div>
        ) : (
          <div className="flex h-full items-center justify-center p-6">
            <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center">
              <File size={40} className="mx-auto text-primary"/>
              <h2 className="mt-4 font-serif text-2xl">Preview unavailable</h2>
              <p className="mt-2 text-sm text-muted-foreground">This file type cannot be previewed in Flexus.</p>
              <a href={src} download={file.name} target="_blank" rel="noreferrer" className="mt-6 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground"><Download size={15}/> Download file</a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}


function WhiteboardCardPreview({ content }: { content: any }) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const elements = Array.isArray(content?.elements)
    ? content.elements.filter((element: any) => element && !element.isDeleted)
    : [];

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setPreviewUrl(null);
    if (!elements.length) return;

    void (async () => {
      const module = await import("@excalidraw/excalidraw");
      const svg = await module.exportToSvg({
        elements,
        appState: { ...(content?.appState || {}), exportWithDarkMode: false },
        files: content?.files || {},
        exportPadding: 8,
      });
      if (cancelled) return;
      objectUrl = URL.createObjectURL(new Blob([svg.outerHTML], { type: "image/svg+xml" }));
      setPreviewUrl(objectUrl);
    })().catch(() => {
      if (!cancelled) setPreviewUrl(null);
    });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [content]);

  return (
    <div className="flex h-24 items-center justify-center overflow-hidden rounded-lg border border-border/60 bg-white dark:bg-zinc-950">
      {previewUrl && elements.length > 0 ? (
        <img src={previewUrl} alt="" aria-hidden="true" className="h-full w-full object-contain" />
      ) : null}
    </div>
  );
}

function getDocumentPreviewLines(content: unknown): Array<{ text: string; kind: string }> {
  let parsed: any = content;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return parsed.trim() ? [{ text: parsed.trim(), kind: "paragraph" }] : [];
    }
  }

  const lines: Array<{ text: string; kind: string }> = [];
  const collectText = (node: any): string => {
    if (!node) return "";
    if (node.type === "text") return typeof node.text === "string" ? node.text : "";
    if (!Array.isArray(node.content)) return "";
    return node.content.map(collectText).filter(Boolean).join(" ");
  };

  const visit = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "paragraph" || node.type === "heading" || node.type === "listItem" || node.type === "blockquote") {
      const text = collectText(node).trim();
      if (text) lines.push({ text, kind: node.type });
      return;
    }
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };

  visit(parsed);
  return lines.slice(0, 8);
}

function DocumentCardPreview({ content }: { content: unknown }) {
  const lines = useMemo(() => getDocumentPreviewLines(content), [content]);

  return (
    <div className="h-24 overflow-hidden rounded-lg border border-border/60 bg-white px-3 py-2 shadow-inner">
      {lines.length > 0 ? (
        <div className="space-y-1.5">
          {lines.map((line, index) => (
            <p
              key={index}
              className={line.kind === "heading"
                ? "overflow-hidden text-ellipsis whitespace-nowrap text-[7px] font-bold leading-tight text-zinc-800"
                : line.kind === "listItem"
                  ? "overflow-hidden text-ellipsis whitespace-nowrap pl-1 text-[6px] leading-tight text-zinc-600"
                  : "overflow-hidden text-ellipsis whitespace-nowrap text-[6px] leading-tight text-zinc-600"}
            >
              {line.kind === "listItem" ? "• " : ""}{line.text}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}


function PdfCardPreview({ file }: { file: FileRow }) {
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    void (async () => {
      const signed = await api<{ signedURL: string }>(
        '/storage/v1/object/sign/user-files/' + file.storage_path.split('/').map(encodeURIComponent).join('/'),
        { method: 'POST', body: JSON.stringify({ expiresIn: 3600 }) },
      );
      const src = signed.signedURL.startsWith('http') ? signed.signedURL : url + '/storage/v1' + signed.signedURL;
      const pdf = await pdfjsLib.getDocument(src).promise;
      const page = await pdf.getPage(1);
      const viewport = page.getViewport({ scale: 0.8 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Could not create PDF preview canvas.');
      await page.render({ canvasContext: context, viewport }).promise;
      if (!cancelled) setPreview(canvas.toDataURL('image/png'));
      canvas.width = 0;
      canvas.height = 0;
    })().catch(() => { if (!cancelled) setPreview(null); });
    return () => { cancelled = true; };
  }, [file.id, file.storage_path]);
  return (
    <div className="flex h-24 items-center justify-center overflow-hidden rounded-lg border border-border/60 bg-zinc-950">
      {preview ? <img src={preview} alt="" aria-hidden="true" className="h-full w-full object-contain" /> : null}
    </div>
  );
}

function StudyKitCardPreview({ flashcards }: { flashcards: unknown[] }) {
  const getTerm = (card: unknown): string => {
    if (typeof card === 'string') return card.trim();
    if (!card || typeof card !== 'object') return '';
    const item = card as Record<string, any>;
    const candidates = [
      item.term,
      item.front,
      item.question,
      item.word,
      item.title,
      item.prompt,
      item.text,
      item.content?.term,
      item.content?.front,
      item.data?.front,
    ];
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
      if (candidate && typeof candidate === 'object' && typeof candidate.text === 'string' && candidate.text.trim()) {
        return candidate.text.trim();
      }
    }
    return '';
  };

  const terms = flashcards.slice(0, 3).map(getTerm);
  const hasFlashcards = flashcards.length > 0;

  return (
    <div className="grid h-24 grid-cols-3 gap-2 overflow-hidden rounded-lg border border-border/60 bg-white p-2 dark:bg-zinc-950">
      {hasFlashcards ? (
        Array.from({ length: 3 }, (_, index) => {
          const term = terms[index];
          return (
            <div key={index} className="flex min-w-0 flex-col justify-between rounded-md border border-zinc-200 bg-zinc-50 p-1.5 shadow-sm dark:border-zinc-700 dark:bg-zinc-900">
              <div className="h-1 w-5 rounded-full bg-primary/50" />
              {term ? (
                <p className="line-clamp-3 break-words text-[7px] font-medium leading-tight text-zinc-700 dark:text-zinc-200">
                  {term.split(/\s+/).slice(0, 5).join(' ')}
                </p>
              ) : (
                <div className="space-y-1">
                  <div className="h-1 rounded bg-zinc-200 dark:bg-zinc-700" />
                  <div className="h-1 w-2/3 rounded bg-zinc-200 dark:bg-zinc-700" />
                </div>
              )}
            </div>
          );
        })
      ) : (
        <div className="col-span-3 grid grid-cols-3 gap-2">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="rounded-md border border-dashed border-zinc-300 bg-zinc-50/70 dark:border-zinc-700 dark:bg-zinc-900/60" />
          ))}
        </div>
      )}
    </div>
  );
}

export default function FilesPage() {
  const me = getStoredUser();
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const [files, setFiles] = useState<FileRow[]>([]);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [documentShares, setDocumentShares] = useState<DocumentShareRow[]>([]);
  const [whiteboards, setWhiteboards] = useState<WhiteboardRow[]>([]);
  const [whiteboardShares, setWhiteboardShares] = useState<WhiteboardShareRow[]>([]);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const newMenuRef = useRef<HTMLDivElement>(null);
  const [kits, setKits] = useState<LocalKit[]>(() => readLocalKits());
  const [selected, setSelected] = useState<string | null>(null);
  const [folderDrawerOpen, setFolderDrawerOpen] = useState(false);
  const [section, setSection] = useState<'mine' | 'shared'>('mine');
  const [search, setSearch] = useState('');
  const [globalSearch, setGlobalSearch] = useState('');
  const [debouncedGlobalSearch, setDebouncedGlobalSearch] = useState('');
  const globalSearchRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [generationJob, setGenerationJob] = useState<GenerationJob | null>(null);
  const [generatedPanel, setGeneratedPanel] = useState<GeneratedPanel | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [modal, setModal] = useState<{ file: FileRow; url?: string; annotating?: boolean } | null>(null);
  const [annotatedFileIds, setAnnotatedFileIds] = useState<Set<string>>(() => new Set());
  const [dialog, setDialog] = useState<{ kind: 'folder' | 'rename' | 'share' | 'document-share' | 'whiteboard-share' | 'move'; id?: string; name?: string; fileId?: string } | null>(null);
  const [moveItem, setMoveItem] = useState<{ kind: 'file' | 'folder' | 'document' | 'whiteboard'; id: string; name: string; currentFolderId: string | null } | null>(null);
  const [moveTargetId, setMoveTargetId] = useState('');
  const [deleteDialog, setDeleteDialog] = useState<{ kind: 'file' | 'document' | 'kit' | 'whiteboard'; id: string; name: string } | null>(null);
  const [dialogValue, setDialogValue] = useState('');
  const [editingItem, setEditingItem] = useState<{ kind: 'file' | 'folder' | 'document' | 'whiteboard'; id: string } | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [sharedUser, setSharedUser] = useState<UserRow[]>([]);
  const [pinned, setPinned] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('flexus-file-pins') || '[]'); } catch { return []; }
  });

  const load = async () => {
    if (!me) return;
    setError('');
    try {
      const [fs, fl, sh, docs, docShares, wbs, wbShares, annotations] = await Promise.all([
        api<FolderRow[]>('/rest/v1/folders?select=*&order=name.asc'),
        api<FileRow[]>('/rest/v1/files?select=*&order=created_at.desc'),
        api<ShareRow[]>('/rest/v1/file_shares?select=*'),
        api<DocumentRow[]>('/rest/v1/documents?select=*&order=updated_at.desc'),
        api<DocumentShareRow[]>('/rest/v1/document_shares?select=*'),
        api<WhiteboardRow[]>('/rest/v1/whiteboards?select=*&order=updated_at.desc'),
        api<WhiteboardShareRow[]>('/rest/v1/whiteboard_shares?select=*'),
        api<AnnotationListRow[]>(`/rest/v1/annotations?select=file_id,owner_id&owner_id=eq.${encodeURIComponent(me.id)}`),
      ]);
      const normalizedFolders = await ensureRoot(fs);
      setFolders(normalizedFolders);
      setFiles(fl);
      setShares(sh);
      setDocuments(docs);
      setDocumentShares(docShares);
      setWhiteboards(wbs);
      setWhiteboardShares(wbShares);
      setAnnotatedFileIds(new Set(annotations.map(annotation => annotation.file_id).filter(Boolean)));
      setKits(readLocalKits());
    } catch (e) {
      if (isJwtError(e)) {
        setError(AUTH_RETRY_MESSAGE);
        window.setTimeout(() => window.location.reload(), AUTH_RETRY_DELAY_MS * 2);
      } else {
        setError(e instanceof Error ? e.message : 'Could not load your files.');
      }
    }
  };

  useEffect(() => { void load(); }, [me?.id]);

  useEffect(() => {
    if (!generationJob || generationJob.status !== 'generating') return;
    const timer = window.setInterval(() => {
      setGenerationJob(current => current && current.status === 'generating'
        ? { ...current, progress: Math.min(90, current.progress + 4) }
        : current);
    }, 500);
    return () => window.clearInterval(timer);
  }, [generationJob?.cardId, generationJob?.kind, generationJob?.status]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedGlobalSearch(globalSearch.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [globalSearch]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        globalSearchRef.current?.focus();
      }
      if (event.key === 'Escape' && document.activeElement === globalSearchRef.current) {
        setGlobalSearch('');
        setDebouncedGlobalSearch('');
        globalSearchRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    try { localStorage.setItem('flexus-file-pins', JSON.stringify(pinned)); } catch {}
  }, [pinned]);

  useEffect(() => {
    if (!newMenuOpen) return;
    const close = (event: MouseEvent) => {
      if (newMenuRef.current && !newMenuRef.current.contains(event.target as Node)) setNewMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [newMenuOpen]);

  const ensureRoot = async (loadedFolders: FolderRow[]) => {
    if (!me) return loadedFolders;

    const existing = loadedFolders.find(
      (folder) =>
        folder.owner_id === me.id &&
        folder.parent_folder_id === null &&
        folder.name === 'My Files',
    );

    if (existing) return loadedFolders;

    try {
      const created = await api<FolderRow[]>(
        '/rest/v1/folders?select=*&on_conflict=owner_id%2Cparent_folder_id%2Cname',
        {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
          body: JSON.stringify({ name: 'My Files', owner_id: me.id, parent_folder_id: null }),
        },
      );
      return created[0] ? [...loadedFolders, created[0]] : loadedFolders;
    } catch {
      const roots = await api<FolderRow[]>(
        `/rest/v1/folders?select=*&owner_id=eq.${me.id}&parent_folder_id=is.null&name=eq.My%20Files&limit=1`,
      );
      return roots[0] ? [...loadedFolders, roots[0]] : loadedFolders;
    }
  };

  const mine = useMemo(() => files.filter(f => f.owner_id === me?.id), [files, me?.id]);
  const directShared = useMemo(() => files.filter(f => shares.some(s => s.file_id === f.id && s.shared_with_user_id === me?.id)), [files, shares, me?.id]);
  const sharedFolderIds = useMemo(() => {
    const ids = new Set<string>();
    shares.filter(s => s.folder_id && s.shared_with_user_id === me?.id).forEach(s => ids.add(s.folder_id!));
    let changed = true;
    while (changed) {
      changed = false;
      folders.forEach(f => { if (f.parent_folder_id && ids.has(f.parent_folder_id) && !ids.has(f.id)) { ids.add(f.id); changed = true; } });
    }
    return ids;
  }, [folders, shares, me?.id]);
  const sharedFiles = useMemo(() => files.filter(f => directShared.includes(f) || (f.folder_id && sharedFolderIds.has(f.folder_id))), [files, directShared, sharedFolderIds]);
  const mineDocuments = useMemo(() => documents.filter(d => d.owner_id === me?.id), [documents, me?.id]);
  const sharedDocuments = useMemo(() => documents.filter(d => documentShares.some(s => s.document_id === d.id && s.shared_with_user_id === me?.id)), [documents, documentShares, me?.id]);
  const mineWhiteboards = useMemo(() => whiteboards.filter(w => w.owner_id === me?.id), [whiteboards, me?.id]);
  const sharedWhiteboards = useMemo(() => whiteboards.filter(w => whiteboardShares.some(s => s.whiteboard_id === w.id && s.shared_with_user_id === me?.id)), [whiteboards, whiteboardShares, me?.id]);
  const visibleFolders = section === 'mine' ? folders.filter(f => f.owner_id === me?.id) : folders.filter(f => sharedFolderIds.has(f.id));
  const visibleFiles = section === 'mine' ? mine : sharedFiles;
  const visibleDocuments = section === 'mine' ? mineDocuments : sharedDocuments;
  const visibleWhiteboards = section === 'mine' ? mineWhiteboards : sharedWhiteboards;
  const currentWhiteboards = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleWhiteboards.filter(w => (!selected || w.folder_id === selected) && (!q || w.title.toLowerCase().includes(q)));
  }, [visibleWhiteboards, selected, search]);

  const currentFolders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleFolders.filter(folder => folder.parent_folder_id === selected && (!q || folder.name.toLowerCase().includes(q)));
  }, [visibleFolders, selected, search]);
  const currentFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleFiles.filter(f => f.folder_id === selected && (!q || f.name.toLowerCase().includes(q)));
  }, [visibleFiles, selected, search]);
  const currentDocuments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleDocuments.filter(d => d.folder_id === selected && (!q || d.title.toLowerCase().includes(q)));
  }, [visibleDocuments, selected, search]);
  const totalBytes = mine.reduce((n,f) => n + Number(f.size || 0), 0);
  const quick = folders.filter(f => pinned.includes(f.id) && f.owner_id === me?.id);
  const root = folders.find(f => f.owner_id === me?.id && f.parent_folder_id === null);
  const studyKitsFolder = folders.find(f => isStudyKitsFolder(f, root?.id));
  const studyKits = studyKitsFolder ? kits : [];
  const recentItems = [...(section === 'mine' ? mine : sharedFiles).slice(0, 4).map(file => ({ kind: 'file' as const, date: file.created_at, file })),
    ...(section === 'mine' ? mineDocuments : sharedDocuments).slice(0, 4).map(document => ({ kind: 'document' as const, date: document.updated_at, document })),
    ...(section === 'mine' ? mineWhiteboards : sharedWhiteboards).slice(0, 4).map(whiteboard => ({ kind: 'whiteboard' as const, date: whiteboard.updated_at, whiteboard })),
    ...(section === 'mine' ? studyKits : []).slice(0, 3).map(kit => ({ kind: 'kit' as const, date: kit.createdAt || '', kit }))]
    .sort((a, b) => +new Date(b.date || 0) - +new Date(a.date || 0))
    .slice(0, 8);

  const folderLocation = (folderId: string | null): string => {
    if (!folderId) return 'My Files';
    const folder = folders.find(item => item.id === folderId);
    if (!folder) return 'My Files';
    const parent = folder.parent_folder_id ? folderLocation(folder.parent_folder_id) : '';
    return parent && parent !== 'My Files' ? `${parent} / ${folder.name}` : folder.name;
  };

  const matchingFolders = debouncedGlobalSearch ? visibleFolders.filter(folder => folder.name.toLowerCase().includes(debouncedGlobalSearch.toLowerCase())).slice(0, 5) : [];
  const matchingFiles = debouncedGlobalSearch ? visibleFiles.filter(file => file.name.toLowerCase().includes(debouncedGlobalSearch.toLowerCase())).slice(0, 5) : [];
  const matchingDocuments = debouncedGlobalSearch ? visibleDocuments.filter(document => document.title.toLowerCase().includes(debouncedGlobalSearch.toLowerCase())).slice(0, 5) : [];
  const matchingWhiteboards = debouncedGlobalSearch ? visibleWhiteboards.filter(board => board.title.toLowerCase().includes(debouncedGlobalSearch.toLowerCase())).slice(0, 5) : [];
  const matchingKits = debouncedGlobalSearch && section === 'mine' ? kits.filter(kit => kit.title.toLowerCase().includes(debouncedGlobalSearch.toLowerCase())).slice(0, 5) : [];
  const hasSearchResults = matchingFolders.length + matchingFiles.length + matchingDocuments.length + matchingWhiteboards.length + matchingKits.length > 0;

  const highlightMatch = (name: string) => {
    const query = debouncedGlobalSearch.toLowerCase();
    const index = name.toLowerCase().indexOf(query);
    if (!query || index < 0) return name;
    return <>{name.slice(0, index)}<mark className="rounded bg-primary/25 text-foreground">{name.slice(index, index + query.length)}</mark>{name.slice(index + query.length)}</>;
  };

  const openSearchResult = (kind: 'folder' | 'file' | 'document' | 'whiteboard' | 'kit', item: any) => {
    setGlobalSearch('');
    setDebouncedGlobalSearch('');
    if (kind === 'folder') {
      setSection(item.owner_id === me?.id ? 'mine' : 'shared');
      setSelected(item.id);
      setFolderDrawerOpen(false);
    } else if (kind === 'file') {
      setSection(item.owner_id === me?.id ? 'mine' : 'shared');
      setSelected(item.folder_id || null);
      void openFile(item);
    } else if (kind === 'document') {
      window.location.assign('/document/' + item.id);
    } else if (kind === 'whiteboard') {
      window.location.assign('/whiteboard?id=' + encodeURIComponent(item.id));
    } else {
      window.location.assign('/kit/' + item.id);
    }
  };

  const children = (parent: string | null) => visibleFolders.filter(f => f.parent_folder_id === parent);

  useEffect(() => {
    if (!me || !root || studyKitsFolder) return;
    void api<FolderRow[]>('/rest/v1/folders?select=*&on_conflict=owner_id%2Cparent_folder_id%2Cname', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({ name: 'Study Kits', owner_id: me.id, parent_folder_id: root.id }),
    }).then((created) => {
      if (created[0]) setFolders(prev => [...prev.filter(folder => folder.id !== created[0].id), created[0]]);
    }).catch((e) => setError(e instanceof Error ? e.message : 'Could not create Study Kits folder.'));
  }, [me?.id, root?.id, studyKitsFolder?.id]);

  const createFolder = async () => {
    if (!me || !dialogValue.trim()) return;
    const parent = section === 'mine' ? (selected || root?.id || null) : null;
    if (!parent && section === 'mine') {
      const normalized = await ensureRoot(folders);
      setFolders(normalized);
      return;
    }
    setBusy(true);
    try {
      const created = await api<FolderRow[]>('/rest/v1/folders?select=*', {
        method: 'POST', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ name: dialogValue.trim(), owner_id: me.id, parent_folder_id: parent }),
      });
      setFolders(prev => [...prev, ...created]); setDialog(null); setDialogValue('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not create folder.'); }
    finally { setBusy(false); }
  };

  const folderDescendantIds = (folderId: string): Set<string> => {
    const descendants = new Set<string>();
    const visit = (parentId: string) => folders.filter(folder => folder.parent_folder_id === parentId).forEach(folder => {
      if (descendants.has(folder.id)) return;
      descendants.add(folder.id);
      visit(folder.id);
    });
    visit(folderId);
    return descendants;
  };

  const openMoveDialog = (item: { kind: 'file' | 'folder' | 'document' | 'whiteboard'; id: string; name: string; currentFolderId: string | null }) => {
    setMoveItem(item);
    setMoveTargetId(item.currentFolderId || root?.id || '');
    setDialog({ kind: 'move', id: item.id, name: item.name });
    setMenu(null);
  };

  const moveSelectedItem = async () => {
    if (!moveItem || !moveTargetId) return;
    if (moveItem.kind === 'folder') {
      if (moveItem.id === root?.id) { setError('The My Files root folder cannot be moved.'); return; }
      if (moveTargetId === moveItem.id || folderDescendantIds(moveItem.id).has(moveTargetId)) {
        setError('A folder cannot be moved into itself or one of its subfolders.');
        return;
      }
    }
    setBusy(true);
    setError('');
    try {
      if (moveItem.kind === 'folder') {
        await api('/rest/v1/folders?id=eq.' + encodeURIComponent(moveItem.id), { method: 'PATCH', body: JSON.stringify({ parent_folder_id: moveTargetId }) });
        setFolders(prev => prev.map(folder => folder.id === moveItem.id ? { ...folder, parent_folder_id: moveTargetId } : folder));
      } else {
        const table = moveItem.kind === 'file' ? 'files' : moveItem.kind === 'document' ? 'documents' : 'whiteboards';
        await api('/rest/v1/' + table + '?id=eq.' + encodeURIComponent(moveItem.id), { method: 'PATCH', body: JSON.stringify({ folder_id: moveTargetId }) });
        if (moveItem.kind === 'file') setFiles(prev => prev.map(item => item.id === moveItem.id ? { ...item, folder_id: moveTargetId } : item));
        if (moveItem.kind === 'document') setDocuments(prev => prev.map(item => item.id === moveItem.id ? { ...item, folder_id: moveTargetId } : item));
        if (moveItem.kind === 'whiteboard') setWhiteboards(prev => prev.map(item => item.id === moveItem.id ? { ...item, folder_id: moveTargetId } : item));
      }
      setDialog(null); setMoveItem(null); setMoveTargetId('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not move item.');
    } finally { setBusy(false); }
  };

  const renameFile = async (file: FileRow, nextName: string) => {
    const name = nextName.trim();
    if (!name || name === file.name) return;
    setBusy(true);
    try {
      await api("/rest/v1/files?id=eq." + file.id, { method: 'PATCH', body: JSON.stringify({ name }) });
      setFiles(prev => prev.map(f => f.id === file.id ? { ...f, name } : f));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not rename file.'); }
    finally { setBusy(false); }
  };

  const renameFolderById = async (id: string, name: string) => {
    setBusy(true);
    try {
      await api("/rest/v1/folders?id=eq." + id, { method: 'PATCH', body: JSON.stringify({ name }) });
      setFolders(prev => prev.map(f => f.id === id ? { ...f, name } : f));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not rename folder.'); }
    finally { setBusy(false); }
  };

  const saveInlineRename = async () => {
    const item = editingItem;
    const name = editingValue.trim();
    if (!item) return;
    if (!name) { setEditingItem(null); return; }
    if (item.kind === 'file') {
      const file = files.find(f => f.id === item.id);
      if (file) await renameFile(file, name);
    } else if (item.kind === 'whiteboard') {
      const whiteboard = whiteboards.find(candidate => candidate.id === item.id);
      if (whiteboard) await renameWhiteboard(whiteboard, name);
    } else if (item.kind === 'document') {
      setBusy(true);
      try {
        await api(`/rest/v1/documents?id=eq.${item.id}`, { method: 'PATCH', body: JSON.stringify({ title: name }) });
        setDocuments(prev => prev.map(document => document.id === item.id ? { ...document, title: name } : document));
      } catch (e) { setError(e instanceof Error ? e.message : 'Could not rename document.'); }
      finally { setBusy(false); }
    } else {
      const folder = folders.find(f => f.id === item.id);
      if (folder && folder.name !== name) await renameFolderById(item.id, name);
    }
    setEditingItem(null);
  };

  const renameFolder = async () => {
    if (!dialog?.id || !dialogValue.trim()) return;
    setBusy(true);
    try {
      await api(`/rest/v1/folders?id=eq.${dialog.id}`, { method: 'PATCH', body: JSON.stringify({ name: dialogValue.trim() }) });
      setFolders(prev => prev.map(f => f.id === dialog.id ? { ...f, name: dialogValue.trim() } : f));
      setDialog(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not rename folder.'); }
    finally { setBusy(false); }
  };

  const deleteFolder = async (id: string) => {
    if (!confirm('Delete this folder and everything inside it?')) return;
    setBusy(true);
    try {
      await api(`/rest/v1/folders?id=eq.${id}`, { method: 'DELETE' });
      setFolders(prev => prev.filter(f => f.id !== id && f.parent_folder_id !== id));
      setFiles(prev => prev.filter(f => f.folder_id !== id));
      if (selected === id) setSelected(root?.id || null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not delete folder.'); }
    finally { setBusy(false); }
  };

  const upload = async (file: globalThis.File) => {
    if (!me) return;
    const folderId = selected || root?.id;
    if (!folderId) { setError('Your My Files folder is still being created.'); return; }
    setBusy(true); setError('');
    const path = `${me.id}/${folderId}/${Date.now()}-${safeName(file.name)}`;
    try {
      const storageResponse = await authenticatedFetch(`${url}/storage/v1/object/user-files/${encodeURIComponent(path).replace(/%2F/g, '/')}`, {
        method: 'POST',
        headers: { apikey: anon, Authorization: `Bearer ${getAccessToken()}`, 'Content-Type': file.type || 'application/octet-stream', 'x-upsert': 'false' },
        body: file,
      });
      if (!storageResponse.ok) throw new Error((await storageResponse.text()).slice(0, 300) || 'Upload failed.');
      const created = await api<FileRow[]>('/rest/v1/files?select=*', {
        method: 'POST', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ name: file.name, folder_id: folderId, owner_id: me.id, storage_path: path, size: file.size, type: file.type || 'application/octet-stream' }),
      });
      setFiles(prev => [...created, ...prev]);
    } catch (e) {
      try { await authenticatedFetch(`${url}/storage/v1/object/user-files/${path.split('/').map(encodeURIComponent).join('/')}`, { method: 'DELETE', headers: { apikey: anon, Authorization: `Bearer ${getAccessToken()}` } }); } catch {}
      setError(e instanceof Error ? e.message : 'Could not upload file.');
    } finally { setBusy(false); }
  };

  const createSignedUrl = async (file: FileRow) => {
    const response = await api<{ signedURL: string }>('/storage/v1/object/sign/user-files/' + file.storage_path.split('/').map(encodeURIComponent).join('/'), {
      method: 'POST', body: JSON.stringify({ expiresIn: 3600 }),
    });
    return response.signedURL.startsWith('http') ? response.signedURL : `${url}/storage/v1${response.signedURL}`;
  };

  const refreshSignedUrl = async (file: FileRow) => {
    const signed = await createSignedUrl(file);
    setModal(current => current?.file.id === file.id ? { ...current, url: signed } : current);
    return signed;
  };

  const openFile = async (file: FileRow, annotating = false) => {
    if (isGradeReport(file)) {
      window.location.assign('/assistant?gradeReportId=' + encodeURIComponent(file.id));
      return;
    }
    try {
      const signed = await createSignedUrl(file);
      setModal({ file, url: signed, annotating });
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not open file.'); }
  };

  const download = async (file: FileRow) => {
    try {
      const response = await api<{ signedURL: string }>('/storage/v1/object/sign/user-files/' + file.storage_path.split('/').map(encodeURIComponent).join('/'), {
        method: 'POST', body: JSON.stringify({ expiresIn: 3600 }),
      });
      const signed = response.signedURL.startsWith('http') ? response.signedURL : `${url}/storage/v1${response.signedURL}`;
      window.open(signed, '_blank', 'noopener,noreferrer');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not download file.'); }
  };

  const deleteFile = async (file: FileRow) => {
    setBusy(true);
    setError('');
    try {
      await api(`/rest/v1/files?id=eq.${encodeURIComponent(file.id)}`, { method: 'DELETE' });

      const storagePath = file.storage_path.split('/').map(encodeURIComponent).join('/');
      const storageResponse = await authenticatedFetch(`${url}/storage/v1/object/user-files/${storagePath}`, {
        method: 'DELETE',
        headers: {
          apikey: anon,
          Authorization: `Bearer ${getAccessToken()}`,
        },
      });

      if (!storageResponse.ok && storageResponse.status !== 404) {
        const storageMessage = (await storageResponse.text()).slice(0, 300);
        throw new Error(storageMessage || `Storage deletion failed (${storageResponse.status}).`);
      }

      setFiles(prev => prev.filter(f => f.id !== file.id));
      setShares(prev => prev.filter(share => share.file_id !== file.id));
      console.info('[Files] Deleted file', { fileId: file.id, storagePath: file.storage_path });
    } catch (e) {
      console.error('[Files] Failed to delete file', {
        fileId: file.id,
        storagePath: file.storage_path,
        error: e,
      });
      setError(e instanceof Error ? e.message : 'Could not delete file.');
      throw e;
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    const pending = deleteDialog;
    if (!pending) return;

    setBusy(true);
    setError('');

    try {
      if (pending.kind === 'file') {
        const file = files.find(item => item.id === pending.id);
        if (!file) throw new Error('This file is no longer available.');
        await deleteFile(file);
        setDeleteDialog(null);
        return;
      }

      if (pending.kind === 'whiteboard') {
        await api(`/rest/v1/whiteboards?id=eq.${encodeURIComponent(pending.id)}`, { method: 'DELETE' });
        setWhiteboards(prev => prev.filter(whiteboard => whiteboard.id !== pending.id));
        setWhiteboardShares(prev => prev.filter(share => share.whiteboard_id !== pending.id));
        setDeleteDialog(null);
        return;
      }

      if (pending.kind === 'document') {
        await api(`/rest/v1/documents?id=eq.${encodeURIComponent(pending.id)}`, { method: 'DELETE' });
        setDocuments(prev => prev.filter(document => document.id !== pending.id));
        setDocumentShares(prev => prev.filter(share => share.document_id !== pending.id));
        setDeleteDialog(null);
        console.info('[Files] Deleted document', { documentId: pending.id });
        return;
      }

      const raw = localStorage.getItem(KIT_STORAGE);
      const stored = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(stored)) throw new Error('Study kit storage is invalid.');

      const nextKits = stored.filter((kit: LocalKit) => kit?.id !== pending.id);
      if (nextKits.length === stored.length) {
        throw new Error('This study kit is no longer available.');
      }

      localStorage.setItem(KIT_STORAGE, JSON.stringify(nextKits));
      setKits(prev => prev.filter(kit => kit.id !== pending.id));

      try {
        await api(`/rest/v1/study_kits?id=eq.${encodeURIComponent(pending.id)}`, { method: 'DELETE' });
      } catch (e) {
        console.error('[Files] Study kit was removed locally but Supabase deletion failed', {
          kitId: pending.id,
          error: e,
        });
        setError('Study kit removed from this device, but its cloud copy could not be deleted.');
      }

      console.info('[Files] Deleted study kit', { kitId: pending.id });
      setDeleteDialog(null);
    } catch (e) {
      console.error('[Files] Delete failed', {
        kind: pending.kind,
        id: pending.id,
        name: pending.name,
        error: e,
      });
      setError(e instanceof Error ? e.message : 'Could not delete item.');
    } finally {
      setBusy(false);
    }
  };

  const searchUsers = async (q: string) => {
    setDialogValue(q);
    if (q.trim().length < 2) { setSharedUser([]); return; }
    try {
      const found = await api<UserRow[]>(`/rest/v1/users?select=id,email,display_name&id=neq.${me?.id}&or=(email.ilike.*${encodeURIComponent(q)}*,display_name.ilike.*${encodeURIComponent(q)}*)&limit=8`);
      setSharedUser(found);
    } catch { setSharedUser([]); }
  };

  const share = async (user: UserRow) => {
    if (!dialog) return;
    setBusy(true);
    try {
      const body = dialog.kind === 'share' && dialog.fileId
        ? { file_id: dialog.fileId, shared_with_user_id: user.id, shared_by_user_id: me?.id }
        : { folder_id: dialog.id, shared_with_user_id: user.id, shared_by_user_id: me?.id };
      await api('/rest/v1/file_shares', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(body) });
      setDialog(null); setSharedUser([]);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not share.'); }
    finally { setBusy(false); }
  };

  const createWhiteboard = async () => {
    console.info('[Files] Whiteboard creation started', {
      userId: me?.id ?? null,
      selectedFolderId: selected,
      rootFolderId: root?.id ?? null,
    });
    if (!me) {
      console.error('[Files] Whiteboard creation stopped: no signed-in user');
      setError('You must be signed in to create a whiteboard.');
      return;
    }

    const folderId = selected || root?.id || null;
    const payload = {
      title: 'Untitled Whiteboard',
      content: { type: 'excalidraw', version: 2, elements: [], appState: {}, files: {} },
      owner_id: me.id,
      folder_id: folderId,
    };

    console.info('[Files] Whiteboard creation payload prepared', {
      ownerId: payload.owner_id,
      folderId: payload.folder_id,
      title: payload.title,
    });

    setBusy(true);
    setError('');

    try {
      console.info('[Files] Creating whiteboard in Supabase');
      const created = await api<WhiteboardRow[]>('/rest/v1/whiteboards?select=*', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(payload),
      });

      console.info('[Files] Supabase whiteboard creation response received', {
        count: created.length,
        id: created[0]?.id ?? null,
      });

      if (!created[0]) {
        throw new Error('Supabase created the request but returned no whiteboard row.');
      }

      setWhiteboards(prev => [created[0], ...prev]);
      setNewMenuOpen(false);

      const destination = '/whiteboard?id=' + encodeURIComponent(created[0].id);
      console.info('[Files] Whiteboard created successfully; navigating to editor', {
        whiteboardId: created[0].id,
        destination,
      });
      window.location.assign(destination);
    } catch (e) {
      console.error('[Files] Whiteboard creation failed', {
        userId: me.id,
        folderId,
        error: e,
      });
      setError(e instanceof Error ? e.message : 'Could not create whiteboard.');
    } finally {
      console.info('[Files] Whiteboard creation finished');
      setBusy(false);
    }
  };

  const shareWhiteboard = async (user: UserRow) => {
    if (!dialog?.id || !me) return;
    setBusy(true);
    try {
      await api('/rest/v1/whiteboard_shares', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ whiteboard_id: dialog.id, shared_with_user_id: user.id, shared_by_user_id: me.id }) });
      setDialog(null); setSharedUser([]);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not share whiteboard.'); }
    finally { setBusy(false); }
  };

  const renameWhiteboard = async (whiteboard: WhiteboardRow, nextName: string) => {
    const title = nextName.trim();
    if (!title || title === whiteboard.title) return;
    setBusy(true);
    try {
      const updatedAt = new Date().toISOString();
      await api('/rest/v1/whiteboards?id=eq.' + whiteboard.id, { method: 'PATCH', body: JSON.stringify({ title, updated_at: updatedAt }) });
      setWhiteboards(prev => prev.map(item => item.id === whiteboard.id ? { ...item, title, updated_at: updatedAt } : item));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not rename whiteboard.'); }
    finally { setBusy(false); }
  };

  const createDocument = async () => {
    if (!me) return;
    const folderId = selected || root?.id || null;
    setBusy(true); setError('');
    try {
      const created = await api<DocumentRow[]>('/rest/v1/documents?select=*', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ title: 'Untitled Document', content: { ops: [{ insert: '\n' }] }, owner_id: me.id, folder_id: folderId }),
      });
      if (created[0]) {
        setDocuments(prev => [created[0], ...prev]);
        setNewMenuOpen(false);
        window.location.assign('/document/' + created[0].id);
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not create document.'); }
    finally { setBusy(false); }
  };

  const shareDocument = async (user: UserRow) => {
    if (!dialog?.id || !me) return;
    setBusy(true);
    try {
      await api('/rest/v1/document_shares', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ document_id: dialog.id, shared_with_user_id: user.id, shared_by_user_id: me.id }) });
      setDialog(null); setSharedUser([]);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not share document.'); }
    finally { setBusy(false); }
  };

  const togglePin = (id: string) => setPinned(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);

  const folderTree = (parent: string | null, depth = 0): JSX.Element[] => children(parent).map(folder => (
    <div key={folder.id}>
      <div className="group flex items-center">
        <div role="button" tabIndex={0} onClick={() => setSelected(folder.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' ') setSelected(folder.id)}} className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-secondary ${selected === folder.id ? 'bg-secondary text-foreground' : 'text-muted-foreground'}`} style={{ paddingLeft: 8 + depth * 14 }}>
          {children(folder.id).length ? <ChevronRight size={13} /> : <span className="w-[13px]" />}
          {selected === folder.id ? <FolderOpen size={15} className="text-primary" /> : <Folder size={15} className="text-primary" />}
          {editingItem?.kind === 'folder' && editingItem.id === folder.id ? (
            <input autoFocus value={editingValue} onChange={e=>setEditingValue(e.target.value)}
              onKeyDown={e=>{if(e.key==='Enter') void saveInlineRename(); if(e.key==='Escape') setEditingItem(null);}}
              onBlur={()=>void saveInlineRename()} onDoubleClick={e=>e.stopPropagation()}
              className="min-w-0 flex-1 rounded border border-input bg-background px-1.5 py-0.5 text-xs outline-none" />
          ) : (
            <span onDoubleClick={(e)=>{e.stopPropagation(); setEditingItem({kind:'folder',id:folder.id}); setEditingValue(folder.name);}} className="truncate">{folder.name}</span>
          )}
        </div>
        {folder.owner_id === me?.id && <button onClick={() => setMenu(menu === folder.id ? null : folder.id)} className="rounded p-1 opacity-0 group-hover:opacity-100 hover:bg-secondary"><MoreHorizontal size={14} /></button>}
      </div>
      {menu === folder.id && <div className="ml-auto mr-1 flex items-center gap-1 rounded-lg border border-border bg-card p-1 shadow-xl">
        <button onClick={() => { setEditingItem({kind:'folder',id:folder.id}); setEditingValue(folder.name); setMenu(null); }} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-secondary" title="Rename"><Pencil size={13}/> Rename</button>
        <button onClick={() => { togglePin(folder.id); setMenu(null); }} className="rounded p-1.5 hover:bg-secondary" title="Pin"><Pin size={13}/></button>
        <button onClick={() => { setDialog({ kind:'share', id:folder.id }); setDialogValue(''); setMenu(null); }} className="rounded p-1.5 hover:bg-secondary" title="Share"><Share2 size={13}/></button>
        {folder.id !== root?.id && <button onClick={() => openMoveDialog({kind:'folder',id:folder.id,name:folder.name,currentFolderId:folder.parent_folder_id})} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-secondary" title="Move"><Move size={13}/> Move</button>}
        {folder.id !== root?.id && <button onClick={() => { void deleteFolder(folder.id); setMenu(null); }} className="rounded p-1.5 text-red-300 hover:bg-secondary" title="Delete"><Trash2 size={13}/></button>}
      </div>}
      {folderTree(folder.id, depth + 1)}
    </div>
  ));

  const renameStudyKit = async (kit: LocalKit) => {
    const next = window.prompt('Rename study kit', kit.title)?.trim();
    if (!next || next === kit.title) return;
    try {
      const raw = localStorage.getItem(KIT_STORAGE);
      const stored = raw ? JSON.parse(raw) : [];
      if (Array.isArray(stored)) localStorage.setItem(KIT_STORAGE, JSON.stringify(stored.map((item: LocalKit) => item.id === kit.id ? { ...item, title: next } : item)));
      setKits(prev => prev.map(item => item.id === kit.id ? { ...item, title: next } : item));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not rename study kit.'); }
  };

  const shareStudyKit = async (kit: LocalKit) => {
    const shareUrl = `${window.location.origin}/kit/${kit.id}`;
    try {
      if (navigator.share) await navigator.share({ title: kit.title, url: shareUrl });
      else if (navigator.clipboard) { await navigator.clipboard.writeText(shareUrl); setError(''); }
      else throw new Error('Sharing is not available in this browser.');
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      setError(e instanceof Error ? e.message : 'Could not share study kit.');
    }
  };

  const readPdfText = async (file: FileRow): Promise<string> => {
    const signed = await api<{ signedURL: string }>(
      '/storage/v1/object/sign/user-files/' + file.storage_path.split('/').map(encodeURIComponent).join('/'),
      { method: 'POST', body: JSON.stringify({ expiresIn: 3600 }) },
    );
    const src = signed.signedURL.startsWith('http') ? signed.signedURL : url + '/storage/v1' + signed.signedURL;
    const pdf = await pdfjsLib.getDocument(src).promise;
    const pages: string[] = [];
    try {
      for (let pageNumber = 1; pageNumber <= Math.min(pdf.numPages, 40); pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const textContent = await page.getTextContent();
        const pageText = (textContent.items as Array<{ str?: string }>)
          .map(item => item.str || '')
          .filter(Boolean)
          .join(' ');
        if (pageText.trim()) pages.push(pageText.trim());
        if (pages.join('\n').length >= 50000) break;
      }
    } finally {
      await pdf.destroy();
    }
    return pages.join('\n\n').slice(0, 50000).trim();
  };

  const runCardGeneration = async (
    cardId: string,
    fileName: string,
    kind: GenerationKind,
    readSource: () => Promise<string>,
  ) => {
    setMenu(null);
    setError('');
    setGenerationJob({ cardId, fileName, kind, status: 'generating', progress: 8 });
    try {
      const source = (await readSource()).trim();
      const contentLabel = kind === 'flashcards' ? 'flashcards' : kind === 'quiz' ? 'quiz' : 'study plan';
      if (source.length < 200) {
        setGenerationJob(current => current?.cardId === cardId && current.kind === kind
          ? { ...current, status: 'error', error: `Not enough content to generate ${contentLabel}. Try using a longer document.` }
          : current);
        return;
      }
      const title = fileName.replace(/\.[^.]+$/, '').trim() || fileName;
      const response = await fetch('/api/generate-kit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          planDays: 7,
          materials: [{ name: fileName, kind: 'notes', text: source }],
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        if (payload?.code === 'INSUFFICIENT_CONTENT') {
          throw new Error(`Not enough content to generate ${contentLabel}. Try using a longer document.`);
        }
        throw new Error('GENERATION_FAILED');
      }
      const result: GenerationResult = {
        flashcards: Array.isArray(payload?.flashcards) ? payload.flashcards : [],
        questions: Array.isArray(payload?.questions) ? payload.questions : [],
        reviewPlan: Array.isArray(payload?.reviewPlan) ? payload.reviewPlan : [],
        chapters: Array.isArray(payload?.chapters) ? payload.chapters : [],
      };
      const count = kind === 'flashcards' ? result.flashcards.length
        : kind === 'quiz' ? result.questions.length
          : result.reviewPlan.length;
      if (!count) throw new Error('The generator did not return any ' + (kind === 'studyPlan' ? 'study plan days.' : kind + '.'));
      setGenerationJob(current => current?.cardId === cardId && current.kind === kind
        ? { ...current, status: 'ready', progress: 100, result }
        : current);
    } catch (generationError) {
      const message = generationError instanceof Error && generationError.message.startsWith('Not enough content to generate ')
        ? generationError.message
        : 'Generation failed. Please try again.';
      setGenerationJob(current => current?.cardId === cardId && current.kind === kind
        ? { ...current, status: 'error', error: message }
        : current);
    }
  };

  const generationPopup = (cardId: string) => {
    if (!generationJob || generationJob.cardId !== cardId) return null;
    const job = generationJob;
    const label = job.kind === 'flashcards' ? 'Flashcards' : job.kind === 'quiz' ? 'Quiz' : 'Study Plan';
    const progressClass = job.progress < 20 ? 'w-1/5'
      : job.progress < 40 ? 'w-2/5'
        : job.progress < 60 ? 'w-3/5'
          : job.progress < 80 ? 'w-4/5'
            : 'w-11/12';
    return (
      <div className="absolute left-0 right-0 top-full z-50 mt-2 rounded-xl border border-border bg-card p-3 shadow-2xl">
        <p className="truncate text-xs font-semibold" title={job.fileName}>{job.fileName}</p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {job.status === 'generating' ? 'Generating ' + label + '...' : job.status === 'ready' ? label + ' ready' : 'Could not generate ' + label}
        </p>
        {job.status === 'generating' && (
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-secondary">
            <div className={`h-full rounded-full bg-primary transition-all duration-300 ${progressClass}`} />
          </div>
        )}
        {job.status === 'ready' && job.result && (
          <button type="button" onClick={() => setGeneratedPanel({ fileName: job.fileName, kind: job.kind, result: job.result! })}
            className="mt-3 w-full rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90">
            Open {label}
          </button>
        )}
        {job.status === 'error' && <p className="mt-2 text-[11px] text-red-300">{job.error}</p>}
      </div>
    );
  };

  const kitCard = (kit: LocalKit) => (
    <div key={kit.id} className="group rounded-xl border border-border bg-card p-4 hover:border-primary/40">
      <button type="button" onClick={() => window.location.assign('/kit/' + kit.id)} className="w-full text-left">
        <StudyKitCardPreview flashcards={kit.flashcards || []} />
        <h3 className="mt-3 whitespace-normal break-words text-sm font-medium leading-snug">{kit.title}</h3>
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
          <span>{kit.flashcards?.length || 0} flashcards</span>
          <span>{kit.chapters?.length || 0} chapters</span>
        </p>
      </button>
      <div className="mt-2 flex justify-end">
        <div className="relative">
          <button type="button" onClick={() => setMenu(menu === 'kit:' + kit.id ? null : 'kit:' + kit.id)} className="rounded-md p-1.5 text-muted-foreground hover:bg-secondary" aria-label="More options"><MoreHorizontal size={14}/></button>
          {menu === 'kit:' + kit.id && <div className="absolute right-0 top-8 z-20 w-40 rounded-lg border border-border bg-card p-1 shadow-xl">
            <button type="button" onClick={() => { void renameStudyKit(kit); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Pencil size={13}/> Rename</button>
            <button type="button" onClick={() => { void shareStudyKit(kit); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Share2 size={13}/> Share</button>
            <button type="button" onClick={() => { setDeleteDialog({ kind: 'kit', id: kit.id, name: kit.title }); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs text-red-300 hover:bg-secondary"><Trash2 size={13}/> Delete</button>
            <button type="button" onClick={() => { window.location.assign('/kit/' + kit.id); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><BookOpen size={13}/> Open</button>
          </div>}
        </div>
      </div>
    </div>
  );

  const folderCard = (folder: FolderRow) => (
    <div key={folder.id} onDragOver={event => event.preventDefault()} onDrop={event => { const reportId = event.dataTransfer.getData("application/x-flexus-grade-report"); if (reportId) { event.preventDefault(); void (async () => { try { await api(`/rest/v1/files?id=eq.${encodeURIComponent(reportId)}`, { method: "PATCH", body: JSON.stringify({ folder_id: folder.id }) }); setFiles(previous => previous.map(item => item.id === reportId ? { ...item, folder_id: folder.id } : item)); } catch (e) { setError(e instanceof Error ? e.message : "Could not move Grade Report."); } })(); } }} className="group rounded-xl border border-border bg-card p-4 hover:border-primary/40">
      <div className="flex items-start gap-3">
        <button type="button" onClick={() => { setSelected(folder.id); setSearch(''); setFolderDrawerOpen(false); }} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Folder size={23}/></div>
          <span className="min-w-0"><span className="block truncate text-sm font-medium">{folder.name}</span><span className="mt-1 block text-[10px] text-muted-foreground">{children(folder.id).length} subfolders</span></span>
        </button>
        {folder.owner_id === me?.id && <div className="relative shrink-0">
          <button type="button" onClick={() => setMenu(menu === 'folder-card:' + folder.id ? null : 'folder-card:' + folder.id)} className="rounded-md p-1.5 text-muted-foreground hover:bg-secondary" aria-label="Folder options"><MoreHorizontal size={14}/></button>
          {menu === 'folder-card:' + folder.id && <div className="absolute right-0 top-8 z-20 w-40 rounded-lg border border-border bg-card p-1 shadow-xl">
            <button type="button" onClick={() => { setEditingItem({kind:'folder',id:folder.id}); setEditingValue(folder.name); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Pencil size={13}/> Rename</button>
            <button type="button" onClick={() => { togglePin(folder.id); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Pin size={13}/> Pin</button>
            {folder.id !== root?.id && <button type="button" onClick={() => openMoveDialog({kind:'folder',id:folder.id,name:folder.name,currentFolderId:folder.parent_folder_id})} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Move size={13}/> Move</button>}
            {folder.id !== root?.id && <button type="button" onClick={() => { void deleteFolder(folder.id); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs text-red-300 hover:bg-secondary"><Trash2 size={13}/> Delete</button>}
          </div>}
        </div>}
      </div>
    </div>
  );

  const whiteboardCard = (whiteboard: WhiteboardRow) => (
    <div key={whiteboard.id} className="group rounded-xl border border-border bg-card p-4 hover:border-primary/40">
      <button type="button" onClick={() => window.location.assign('/whiteboard?id=' + encodeURIComponent(whiteboard.id))} className="w-full text-left">
        <WhiteboardCardPreview content={whiteboard.content} />
        <p className="mt-3 whitespace-normal break-words text-sm font-medium leading-snug" title={whiteboard.title}>{whiteboard.title}</p>
        <p className="mt-1 text-[10px] text-muted-foreground">Whiteboard · {formatDate(whiteboard.updated_at)}</p>
      </button>
      {whiteboard.owner_id === me?.id && <div className="mt-3 flex justify-end opacity-0 transition-opacity group-hover:opacity-100">
        <div className="relative">
          <button type="button" onClick={() => setMenu(menu === 'wb:' + whiteboard.id ? null : 'wb:' + whiteboard.id)} className="rounded-md p-1.5 text-muted-foreground hover:bg-secondary" aria-label="More options"><MoreHorizontal size={14}/></button>
          {menu === 'wb:' + whiteboard.id && <div className="absolute right-0 top-8 z-20 w-40 rounded-lg border border-border bg-card p-1 shadow-xl">
            <button type="button" onClick={() => openMoveDialog({kind:'whiteboard',id:whiteboard.id,name:whiteboard.title,currentFolderId:whiteboard.folder_id})} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Move size={13}/> Move</button>
            <button type="button" onClick={() => { const next = window.prompt('Rename whiteboard', whiteboard.title)?.trim(); if (next && next !== whiteboard.title) void renameWhiteboard(whiteboard, next); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Pencil size={13}/> Rename</button>
            <button type="button" onClick={() => { setDialog({ kind:'whiteboard-share', id:whiteboard.id }); setDialogValue(''); setSharedUser([]); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Share2 size={13}/> Share</button>
            <button type="button" onClick={() => { setDeleteDialog({ kind:'whiteboard', id:whiteboard.id, name:whiteboard.title }); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs text-red-300 hover:bg-secondary"><Trash2 size={13}/> Delete</button>
          </div>}
        </div>
      </div>}
    </div>
  );

  const documentCard = (document: DocumentRow) => (
    <div key={document.id} className="group relative rounded-xl border border-border bg-card p-4 hover:border-primary/40">
      <button type="button" onClick={() => window.location.assign('/document/' + document.id)} className="w-full text-left">
        <DocumentCardPreview content={document.content} />
        <p className="mt-3 whitespace-normal break-words text-sm font-medium leading-snug" title={document.title}>{document.title}</p>
        <p className="mt-1 text-[10px] text-muted-foreground">Document · {formatDate(document.updated_at)}</p>
      </button>
      {document.owner_id === me?.id && (
        <div className="mt-3 flex justify-end opacity-0 transition-opacity group-hover:opacity-100">
          <div className="relative">
            <button type="button" onClick={() => setMenu(menu === 'doc:' + document.id ? null : 'doc:' + document.id)} className="rounded-md p-1.5 text-muted-foreground hover:bg-secondary" aria-label="More options"><MoreHorizontal size={14}/></button>
            {menu === 'doc:' + document.id && <div className="absolute right-0 top-8 z-20 w-40 rounded-lg border border-border bg-card p-1 shadow-xl">
              <button type="button" onClick={() => void runCardGeneration('document:' + document.id, document.title, 'flashcards', async () => extractDocumentText(document.content))} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary">Generate Flashcards</button>
              <button type="button" onClick={() => void runCardGeneration('document:' + document.id, document.title, 'quiz', async () => extractDocumentText(document.content))} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary">Generate Quiz</button>
              <button type="button" onClick={() => void runCardGeneration('document:' + document.id, document.title, 'studyPlan', async () => extractDocumentText(document.content))} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary">Generate Study Plan</button>
              <button type="button" onClick={() => openMoveDialog({kind:'document',id:document.id,name:document.title,currentFolderId:document.folder_id})} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Move size={13}/> Move</button>
              <button type="button" onClick={() => { const next = window.prompt('Rename document', document.title)?.trim(); if (next && next !== document.title) void (async () => { setBusy(true); try { await api(`/rest/v1/documents?id=eq.${document.id}`, { method: 'PATCH', body: JSON.stringify({ title: next }) }); setDocuments(prev => prev.map(item => item.id === document.id ? { ...item, title: next } : item)); } catch (e) { setError(e instanceof Error ? e.message : 'Could not rename document.'); } finally { setBusy(false); } })(); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Pencil size={13}/> Rename</button>
              <button type="button" onClick={() => { setDialog({ kind:'document-share', id:document.id }); setDialogValue(''); setSharedUser([]); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Share2 size={13}/> Share</button>
              <button type="button" onClick={() => { setDeleteDialog({ kind:'document', id:document.id, name:document.title }); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs text-red-300 hover:bg-secondary"><Trash2 size={13}/> Delete</button>
            </div>}
          </div>
        </div>
      )}
      {generationPopup('document:' + document.id)}
    </div>
  );

  const fileCard = (file: FileRow) => {
    const isReport = isGradeReport(file);
    const reportMeta = isReport ? gradeReportMetadata(file.type) : {};
    const reportDate = reportMeta['graded-at'] || file.created_at;
    const isPdf = !isReport && (file.type.toLowerCase().includes('pdf') || /\\.pdf$/i.test(file.name));
    const Icon = iconFor(file.type, file.name);
    return (
      <div key={file.id} draggable={isReport} onDragStart={event => { if (isReport) event.dataTransfer.setData("application/x-flexus-grade-report", file.id); }} className="group relative rounded-xl border border-border bg-card p-4 hover:border-primary/40">
        <div role="button" tabIndex={0} onClick={() => void openFile(file)}
          onKeyDown={e=>{if(e.key==='Enter'||e.key===' ') void openFile(file)}}
          className="w-full text-left" aria-label={'Open ' + file.name}>
          {isPdf ? <PdfCardPreview file={file} /> : (
            <div className="flex h-24 items-center justify-center rounded-lg bg-secondary/60">
              <Icon size={34} className="text-primary" />
            </div>
          )}
          {editingItem?.kind === 'file' && editingItem.id === file.id ? (
            <input autoFocus value={editingValue} onChange={e=>setEditingValue(e.target.value)}
              onKeyDown={e=>{if(e.key==='Enter') void saveInlineRename(); if(e.key==='Escape') setEditingItem(null);}}
              onBlur={()=>void saveInlineRename()} onDoubleClick={e=>e.stopPropagation()}
              className="mt-3 h-7 w-full rounded border border-input bg-background px-1.5 text-sm outline-none" />
          ) : (
            <p onDoubleClick={(e)=>{e.stopPropagation(); setEditingItem({kind:'file',id:file.id}); setEditingValue(file.name);}}
              className="mt-3 whitespace-normal break-words text-sm font-medium leading-snug" title={isReport ? file.name.replace(/ - Grade Report\.json$/i, '') : file.name}>
              {isReport ? file.name.replace(/ - Grade Report\.json$/i, '') : file.name}
            </p>
          )}
          {isReport ? <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
            <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 font-medium text-primary">Grade Report</span>
            <span className="font-semibold text-foreground">{reportMeta.score ? reportMeta.score + '%' : 'Graded'}{reportMeta.grade ? ' · ' + reportMeta.grade : ''}</span>
            <span>{formatDate(reportDate)}</span>
          </div> : <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
            {formatBytes(Number(file.size))} · {formatDate(file.created_at)}
            {annotatedFileIds.has(file.id) && <span className="rounded-full border border-cyan-300/20 bg-cyan-300/10 px-1.5 py-0.5 font-medium text-cyan-200">Annotated</span>}
          </p>}
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          {file.owner_id === me?.id && (
            <div className="relative">
              <button type="button" onClick={() => setMenu(menu === file.id ? null : file.id)}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
                title="More options" aria-label="More options"><MoreHorizontal size={14}/></button>
              {menu === file.id && (
                <div className="absolute right-0 top-8 z-20 w-48 rounded-lg border border-border bg-card p-1 shadow-xl">
                  <button type="button" onClick={() => openMoveDialog({kind:'file',id:file.id,name:file.name,currentFolderId:file.folder_id})} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Move size={13}/> Move</button>
                  <button type="button" onClick={() => { void download(file); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Download size={13}/> Download</button>
                  <button type="button" onClick={() => { setEditingItem({kind:'file',id:file.id}); setEditingValue(file.name); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Pencil size={13}/> Rename</button>
                  <button type="button" onClick={() => { setDialog({ kind:'share', fileId:file.id }); setDialogValue(''); setMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary"><Share2 size={13}/> Share</button>
                  {isPdf && <>
                    <button type="button" onClick={() => void runCardGeneration('file:' + file.id, file.name, 'flashcards', () => readPdfText(file))} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary">Generate Flashcards</button>
                    <button type="button" onClick={() => void runCardGeneration('file:' + file.id, file.name, 'quiz', () => readPdfText(file))} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary">Generate Quiz</button>
                    <button type="button" onClick={() => void runCardGeneration('file:' + file.id, file.name, 'studyPlan', () => readPdfText(file))} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-secondary">Generate Study Plan</button>
                  </>}
                  <button type="button" onClick={() => { setMenu(null); setDeleteDialog({ kind: 'file', id: file.id, name: file.name }); }} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs text-red-300 hover:bg-secondary"><Trash2 size={13}/> Delete</button>
                </div>
              )}
            </div>
          )}
        </div>
        {isPdf && generationPopup('file:' + file.id)}
      </div>
    );
  };

  return <section className="px-5 py-8 sm:px-8">
    <div className="mx-auto max-w-[1500px]">
      {error && <div className="mb-4 rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs text-red-200">{error}</div>}
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div><p className="font-mono text-[10px] uppercase tracking-[.16em] text-primary">Workspace</p><h1 className="mt-1.5 font-sans text-[22px] font-semibold leading-tight tracking-[-.02em]">Your workspace</h1><p className="mt-1.5 text-[13px] text-muted-foreground">Files, study kits, and everything you need</p></div>
        <div className="relative" ref={newMenuRef}>
          <button type="button" onClick={() => setNewMenuOpen(open => !open)} disabled={busy} className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"><Plus size={15}/> New <ChevronDown size={14}/></button>
          {newMenuOpen && <div className="absolute right-0 top-12 z-50 w-56 rounded-xl border border-border bg-card p-1.5 shadow-2xl">
            <button type="button" onClick={() => { setDialog({kind:'folder'}); setDialogValue(''); setNewMenuOpen(false); }} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-secondary"><Folder size={16} className="text-muted-foreground" /> New Folder</button>
            <button type="button" onClick={() => void createDocument()} disabled={busy} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-secondary disabled:opacity-50"><FileText size={16} className="text-muted-foreground" /> New Document</button>
            <button type="button" onClick={() => void createWhiteboard()} disabled={busy} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-secondary disabled:opacity-50"><Pencil size={16} className="text-muted-foreground" /> New Whiteboard</button>
            <label className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-secondary"><UploadCloud size={16} className="shrink-0" /> Upload File<input type="file" accept=".pdf,.docx,.pptx,.xlsx,.txt,.md,.json,.csv,.png,.jpg,.jpeg,.mp4" className="hidden" disabled={busy} onChange={e => { const f=e.target.files?.[0]; if(f) void upload(f); e.currentTarget.value=''; }}/></label>
          </div>}
        </div>
      </div>

      <div className="mt-5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {[['Total Files', mine.length], ['Study Kits', studyKits.length], ['Storage Used', formatBytes(totalBytes)], ['Shared with Me', sharedFiles.length]].map(([label,value]) => <div key={String(label)} className="rounded-lg border border-border bg-card px-3.5 py-3"><p className="text-[10px] font-medium uppercase tracking-[.12em] text-muted-foreground">{label}</p><p className="mt-1.5 text-base font-semibold leading-tight tracking-tight tabular-nums">{value}</p></div>)}
      </div>

      <div className="mt-8 grid gap-8 xl:grid-cols-[280px_1fr]">
        <aside className={folderDrawerOpen ? "rounded-xl border border-border bg-card p-4 max-xl:fixed max-xl:inset-y-0 max-xl:left-0 max-xl:z-[90] max-xl:w-[300px] max-xl:overflow-y-auto max-xl:rounded-none max-xl:shadow-2xl xl:static" : "rounded-xl border border-border bg-card p-4 max-xl:fixed max-xl:inset-y-0 max-xl:left-0 max-xl:z-[90] max-xl:w-[300px] max-xl:overflow-y-auto max-xl:rounded-none max-xl:shadow-2xl max-xl:-translate-x-full xl:static"}>
          <div className="mb-3 flex items-center justify-between xl:hidden"><span className="text-sm font-semibold">Browse folders</span><button type="button" onClick={() => setFolderDrawerOpen(false)} className="flex h-11 w-11 items-center justify-center rounded-lg hover:bg-secondary" aria-label="Close folders"><X size={18}/></button></div><button onClick={() => { setSection('mine'); setSelected(null); setFolderDrawerOpen(false); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs font-medium hover:bg-secondary">
            <FolderOpen size={15} className="text-primary" /> My Files
          </button>
          <button onClick={() => { setSection('shared'); setSelected(null); }} className="mt-1 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs font-medium hover:bg-secondary">
            <Share2 size={15} className="text-primary" /> Shared with Me
          </button>
          <div className="mt-4 border-t border-border pt-3">{folderTree(null)}</div>
          {quick.length > 0 && <div className="mt-6 border-t border-border pt-4"><p className="px-2 text-[10px] uppercase tracking-[.16em] text-muted-foreground">Quick Access</p>{quick.map(f=><button key={f.id} onClick={()=>{setSection('mine');setSelected(f.id)}} className="mt-2 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-secondary"><Pin size={13} className="text-primary"/>{f.name}</button>)}</div>}
        </aside>
        {folderDrawerOpen && <button type="button" onClick={() => setFolderDrawerOpen(false)} className="fixed inset-0 z-[80] bg-black/50 xl:hidden" aria-label="Close folders" />}

        <div className="min-w-0">
          <div className="relative mb-5">
            <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input ref={globalSearchRef} value={globalSearch} onChange={event => setGlobalSearch(event.target.value)} placeholder="Search files, documents, whiteboards, and study kits..." aria-label="Search all files and workspace content" className="h-12 w-full rounded-xl border border-input bg-card pl-10 pr-20 text-sm outline-none transition-colors focus:border-primary" />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-border px-1.5 py-1 text-[10px] text-muted-foreground">⌘K / Ctrl K</span>
            {globalSearch.trim() && <button type="button" onClick={() => { setGlobalSearch(''); setDebouncedGlobalSearch(''); }} className="absolute right-12 top-1/2 hidden -translate-y-1/2 rounded p-1 hover:bg-secondary sm:block" aria-label="Clear search"><X size={14}/></button>}
            {debouncedGlobalSearch && <div className="absolute left-0 right-0 top-[calc(100%+8px)] z-[70] max-h-[70vh] overflow-y-auto rounded-xl border border-border bg-card p-3 shadow-2xl">
              {!hasSearchResults ? <p className="px-2 py-5 text-sm text-muted-foreground">No results found for <span className="font-medium text-foreground">{debouncedGlobalSearch}</span></p> : <div className="space-y-4">
                {matchingFolders.length > 0 && <section><h3 className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Folders</h3>{matchingFolders.map(item => <button key={item.id} onClick={() => openSearchResult('folder', item)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-secondary"><Folder size={17} className="shrink-0 text-primary"/><span className="min-w-0 flex-1"><span className="block truncate text-sm">{highlightMatch(item.name)}</span><span className="block truncate text-[11px] text-muted-foreground">{folderLocation(item.parent_folder_id)}</span></span></button>)}</section>}
                {matchingFiles.length > 0 && <section><h3 className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Files</h3>{matchingFiles.map(item => { const Icon = iconFor(item.type, item.name); return <button key={item.id} onClick={() => openSearchResult('file', item)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-secondary"><Icon size={17} className="shrink-0 text-primary"/><span className="min-w-0 flex-1"><span className="block truncate text-sm">{highlightMatch(item.name)}</span><span className="block truncate text-[11px] text-muted-foreground">{folderLocation(item.folder_id)}</span></span></button>; })}</section>}
                {matchingDocuments.length > 0 && <section><h3 className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Documents</h3>{matchingDocuments.map(item => <button key={item.id} onClick={() => openSearchResult('document', item)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-secondary"><FileText size={17} className="shrink-0 text-primary"/><span className="min-w-0 flex-1"><span className="block truncate text-sm">{highlightMatch(item.title)}</span><span className="block truncate text-[11px] text-muted-foreground">{folderLocation(item.folder_id)}</span></span></button>)}</section>}
                {matchingWhiteboards.length > 0 && <section><h3 className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Whiteboards</h3>{matchingWhiteboards.map(item => <button key={item.id} onClick={() => openSearchResult('whiteboard', item)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-secondary"><Pencil size={17} className="shrink-0 text-primary"/><span className="min-w-0 flex-1"><span className="block truncate text-sm">{highlightMatch(item.title)}</span><span className="block truncate text-[11px] text-muted-foreground">{folderLocation(item.folder_id)}</span></span></button>)}</section>}
                {matchingKits.length > 0 && <section><h3 className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Study Kits</h3>{matchingKits.map(item => <button key={item.id} onClick={() => openSearchResult('kit', item)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-secondary"><BookOpen size={17} className="shrink-0 text-primary"/><span className="min-w-0 flex-1"><span className="block truncate text-sm">{highlightMatch(item.title)}</span><span className="block truncate text-[11px] text-muted-foreground">{folderLocation(studyKitsFolder?.id || null)}</span></span></button>)}</section>}
              </div>}
            </div>}
          </div>
          <button type="button" onClick={() => setFolderDrawerOpen(true)} className="mb-4 flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-4 text-xs font-semibold xl:hidden"><FolderOpen size={15} className="text-primary"/> Browse folders</button>
          {!selected ? <div>
            <div className="flex items-center justify-between"><div><h2 className="font-serif text-2xl">Recent</h2><p className="mt-1 text-xs text-muted-foreground">Your latest files and study kits</p></div></div>
            {!recentItems.length ? <div className="mt-5 rounded-2xl border border-dashed border-primary/30 bg-card/70 p-12 text-center"><div className="mx-auto flex w-fit items-center gap-2 text-primary"><UploadCloud size={30}/><BookOpen size={30}/></div><h2 className="mt-4 font-serif text-2xl">Nothing here yet</h2><p className="mt-2 text-sm text-muted-foreground">Use + New above to add something to your workspace.</p></div> : <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{recentItems.map(item => item.kind === 'file' ? fileCard(item.file) : item.kind === 'document' ? documentCard(item.document) : item.kind === 'whiteboard' ? whiteboardCard(item.whiteboard) : kitCard(item.kit))}</div>}
            <div className="mt-10"><h2 className="font-serif text-2xl">Quick access</h2>{quick.length ? <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{quick.map(f=><button key={f.id} onClick={()=>{setSection('mine');setSelected(f.id)}} className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 text-left hover:border-primary/40"><Folder size={20} className="text-primary"/><span className="truncate text-sm font-medium">{f.name}</span></button>)}</div> : <p className="mt-3 text-xs text-muted-foreground">Pin folders from their menu to keep them here.</p>}</div>
          </div> : <div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center"><div className="relative flex-1"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search files by name" className="h-10 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-xs outline-none"/></div><div className="flex rounded-lg border border-border p-1"><button onClick={()=>setView('grid')} className={`rounded-md p-1.5 ${view==='grid'?'bg-secondary':''}`}><Grid2X2 size={15}/></button><button onClick={()=>setView('list')} className={`rounded-md p-1.5 ${view==='list'?'bg-secondary':''}`}><List size={15}/></button></div></div>
            <div className="mt-5 flex items-center justify-between"><h2 className="font-serif text-2xl">{section==='shared'?'Shared with Me':(folders.find(f=>f.id===selected)?.name || 'My Files')}</h2><span className="text-xs text-muted-foreground">{currentFolders.length + currentFiles.length + currentDocuments.length + currentWhiteboards.length} items</span></div>
            {selected === studyKitsFolder?.id ? (studyKits.length ? <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{studyKits.filter(k => !search || k.title.toLowerCase().includes(search.toLowerCase())).map(kitCard)}</div> : <div className="mt-4 rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">No study kits yet.</div>) : (currentFolders.length || currentFiles.length || currentDocuments.length || currentWhiteboards.length) ? <div className={view==='grid'?'mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4':'mt-4 space-y-2'}>{currentFolders.map(folderCard)}{currentWhiteboards.map(whiteboardCard)}{currentDocuments.map(documentCard)}{currentFiles.map(fileCard)}</div> : <div className="mt-4 rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">This folder is empty.</div>}
          </div>}
        </div>
      </div>

      {modal?.url && <FileViewer file={modal.file} src={modal.url} onClose={() => setModal(null)} onAnnotationSaved={(fileId) => setAnnotatedFileIds(previous => new Set(previous).add(fileId))} />}

      <aside
        aria-hidden={!generatedPanel}
        className={`fixed inset-y-0 right-0 z-[130] flex w-full max-w-xl flex-col border-l border-border bg-card shadow-2xl transition-transform duration-300 ${generatedPanel ? 'translate-x-0' : 'pointer-events-none translate-x-full'}`}
      >
        {generatedPanel && <>
          <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-5 py-4">
            <div className="min-w-0">
              <h2 className="text-base font-semibold">{generatedPanel.kind === 'flashcards' ? 'Flashcards' : generatedPanel.kind === 'quiz' ? 'Quiz' : 'Study Plan'}</h2>
              <p className="mt-1 truncate text-xs text-muted-foreground" title={generatedPanel.fileName}>{generatedPanel.fileName}</p>
            </div>
            <button type="button" onClick={() => setGeneratedPanel(null)} className="rounded-lg p-2 text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Close generated content"><X size={18}/></button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            <GeneratedStudyKitView result={generatedPanel.result} kind={generatedPanel.kind} />
          </div>
        </>}
      </aside>

      {deleteDialog && <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/30 p-5">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
          <h2 className="font-serif text-2xl">Delete {deleteDialog.kind === 'document' ? 'document' : deleteDialog.kind === 'kit' ? 'study kit' : deleteDialog.kind === 'whiteboard' ? 'whiteboard' : 'file'}?</h2>
          <p className="mt-3 text-sm text-muted-foreground">Are you sure you want to delete {deleteDialog.name}? This cannot be undone.</p>
          <div className="mt-6 flex justify-end gap-2">
            <button type="button" onClick={() => setDeleteDialog(null)} className="rounded-lg border border-border px-4 py-2.5 text-xs font-semibold hover:bg-secondary">Cancel</button>
            <button type="button" disabled={busy} onClick={() => void confirmDelete()} className="rounded-lg bg-red-600 px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-50">Delete</button>
          </div>
        </div>
      </div>}

      {dialog?.kind === 'move' && moveItem && <div className="fixed inset-0 z-[110] flex items-center justify-center bg-background/70 p-5"><div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl"><div className="flex items-center justify-between"><h2 className="font-serif text-2xl">Move {moveItem.kind}</h2><button type="button" onClick={() => { setDialog(null); setMoveItem(null); }} aria-label="Close move dialog"><X size={17}/></button></div><p className="mt-3 text-sm text-muted-foreground">Choose a destination for <span className="font-medium text-foreground">{moveItem.name}</span>.</p><select value={moveTargetId} onChange={e=>setMoveTargetId(e.target.value)} className="mt-5 h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none" disabled={busy}>{root && <option value={root.id}>My Files (root)</option>}{folders.filter(folder=>folder.owner_id===me?.id && folder.id!==root?.id && folder.id!==moveItem.id && !(moveItem.kind==='folder' && folderDescendantIds(moveItem.id).has(folder.id))).map(folder=><option key={folder.id} value={folder.id}>{folder.name}</option>)}</select><button type="button" disabled={busy||!moveTargetId||moveTargetId===moveItem.currentFolderId} onClick={()=>void moveSelectedItem()} className="mt-4 w-full rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground disabled:opacity-50">{busy?'Moving…':'Move here'}</button></div></div>}
      {dialog && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-background/70 p-5"><div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
        <div className="flex items-center justify-between"><h2 className="font-serif text-2xl">{dialog.kind==='folder'?'New Folder':dialog.kind==='rename'?'Rename Folder':'Share with Flexus user'}</h2><button onClick={()=>setDialog(null)}><X size={17}/></button></div>
        {dialog.kind==='share' || dialog.kind==='document-share' || dialog.kind==='whiteboard-share' ? <><input autoFocus value={dialogValue} onChange={e=>void searchUsers(e.target.value)} placeholder="Search by name or email" className="mt-5 h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none"/><div className="mt-3 space-y-1">{sharedUser.map(u=><button key={u.id} onClick={()=>void (dialog.kind==='document-share' ? shareDocument(u) : dialog.kind==='whiteboard-share' ? shareWhiteboard(u) : share(u))} className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-secondary"><span><span className="block text-sm">{u.display_name}</span><span className="block text-[10px] text-muted-foreground">{u.email}</span></span><Share2 size={14}/></button>)}</div></> : <><input autoFocus value={dialogValue} onChange={e=>setDialogValue(e.target.value)} onKeyDown={e=>{if(e.key==='Enter') void (dialog.kind==='folder'?createFolder():renameFolder())}} placeholder="Folder name" className="mt-5 h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none"/><button disabled={busy||!dialogValue.trim()} onClick={()=>void (dialog.kind==='folder'?createFolder():renameFolder())} className="mt-4 w-full rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground disabled:opacity-50">{dialog.kind==='folder'?'Create folder':'Save changes'}</button></>}
      </div></div>}
    </div>
  </section>;
}
