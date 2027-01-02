import { useEffect, useMemo, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TextAlign from '@tiptap/extension-text-align';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import { Color } from '@tiptap/extension-color';
import { TextStyle } from '@tiptap/extension-text-style';
import { Highlight } from '@tiptap/extension-highlight';
import FontFamily from '@tiptap/extension-font-family';
import { Node as TiptapNode, mergeAttributes } from '@tiptap/core';
import DOMPurify from 'dompurify';
import { loadKits, type StoredKit } from '@/lib/kit-store';
import { getAccessToken } from '@/lib/auth';
import { FlashcardViewer, QuizViewer, StudyPlanViewer } from '@/components/study-material-viewers';

type Creation = { id: string; type: 'flashcards' | 'quiz' | 'plan' | 'document' | 'interactive'; title: string; content: any; created_at: string };
type Props = { creation: Creation; onRepairType: (type: Creation['type'], content: any) => void };
type Loaded = { document?: any; kit?: StoredKit; file?: any; fileContent?: any };

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

const TaskList = TiptapNode.create({
  name: 'taskList', group: 'block', content: 'taskItem+',
  parseHTML() { return [{ tag: 'ul[data-type="taskList"]' }]; },
  renderHTML({ HTMLAttributes }) { return ['ul', mergeAttributes(HTMLAttributes, { 'data-type': 'taskList', class: 'document-task-list' }), 0]; },
});
const TaskItem = TiptapNode.create({
  name: 'taskItem', content: 'paragraph block*', defining: true,
  addAttributes() { return { checked: { default: false, parseHTML: element => element.getAttribute('data-checked') === 'true', renderHTML: attributes => ({ 'data-checked': String(attributes.checked === true) }) } }; },
  parseHTML() { return [{ tag: 'li[data-type="taskItem"]' }]; },
  renderHTML({ node, HTMLAttributes }) { return ['li', mergeAttributes(HTMLAttributes, { 'data-type': 'taskItem', class: 'document-task-item' }), ['input', { type: 'checkbox', checked: node.attrs.checked ? 'checked' : null, contenteditable: 'false' }], ['div', { class: 'document-task-content' }, 0]]; },
});
const TableNode = TiptapNode.create({ name: 'table', group: 'block', content: 'tableRow+', parseHTML() { return [{ tag: 'table' }]; }, renderHTML({ HTMLAttributes }) { return ['table', mergeAttributes(HTMLAttributes, { class: 'document-table' }), ['tbody', 0]]; } });
const TableRowNode = TiptapNode.create({ name: 'tableRow', content: '(tableHeader|tableCell)+', parseHTML() { return [{ tag: 'tr' }]; }, renderHTML({ HTMLAttributes }) { return ['tr', HTMLAttributes, 0]; } });
const TableCellNode = TiptapNode.create({ name: 'tableCell', content: 'block+', isolating: true, parseHTML() { return [{ tag: 'td' }]; }, renderHTML({ HTMLAttributes }) { return ['td', mergeAttributes(HTMLAttributes, { class: 'document-table-cell' }), 0]; } });
const TableHeaderNode = TiptapNode.create({ name: 'tableHeader', content: 'block+', isolating: true, parseHTML() { return [{ tag: 'th' }]; }, renderHTML({ HTMLAttributes }) { return ['th', mergeAttributes(HTMLAttributes, { class: 'document-table-header' }), 0]; } });

function documentJson(value: any): any | null {
  const isDoc = (candidate: any) => candidate && typeof candidate === 'object' && candidate.type === 'doc' && Array.isArray(candidate.content);
  if (isDoc(value)) return value;
  if (typeof value === 'string') {
    try { return documentJson(JSON.parse(value)); } catch { return null; }
  }
  if (value && typeof value === 'object') return documentJson(value.document) || documentJson(value.content);
  return null;
}
function cardsFrom(value: any): any[] {
  if (Array.isArray(value)) return normalizeCards(value);
  if (Array.isArray(value?.flashcards) && value.flashcards.length) return normalizeCards(value.flashcards);
  if (Array.isArray(value?.cards) && value.cards.length) return normalizeCards(value.cards);
  const nested = value?.kit_data || value?.content || value?.data;
  if (nested && nested !== value) return cardsFrom(nested);
  return [];
}
function isFullKit(value: any): boolean {
  return Boolean(value && typeof value === 'object' && (
    value.courseLabel || value.overview || Array.isArray(value.chapters) ||
    Array.isArray(value.reviewPlan) || Array.isArray(value.questions)
  ));
}
function normalizeKit(value: any): StoredKit {
  return {
    id: String(value?.id || ''),
    title: String(value?.title || 'Study kit'),
    courseLabel: String(value?.courseLabel || 'Study kit'),
    overview: String(value?.overview || ''),
    chapters: Array.isArray(value?.chapters) ? value.chapters : [],
    reviewPlan: Array.isArray(value?.reviewPlan) ? value.reviewPlan : [],
    questions: Array.isArray(value?.questions) ? value.questions : [],
    flashcards: Array.isArray(value?.flashcards) ? value.flashcards : [],
    materials: Array.isArray(value?.materials) ? value.materials : [],
    createdAt: String(value?.createdAt || ''),
  };
}
function normalizeCards(cards: any[]) {
  return cards.map((card, index) => ({ id: String(card?.id || index), front: String(card?.front || card?.question || ''), back: String(card?.back || card?.answer || ''), hint: card?.hint || null, chapterId: String(card?.chapterId || '') })).filter(card => card.front.trim() && card.back.trim());
}
function safeInteractiveHtml(value: string) {
  const clean = DOMPurify.sanitize(String(value || ''), { WHOLE_DOCUMENT: true, ADD_TAGS: ['script'], FORBID_TAGS: ['iframe', 'object', 'embed', 'base', 'form'], FORBID_ATTR: ['srcdoc', 'formaction'] }) as string;
  const parsed = new DOMParser().parseFromString(clean, 'text/html');
  parsed.querySelectorAll('script[src], link[href], base, iframe, object, embed, form').forEach(node => node.remove());
  parsed.querySelectorAll('meta[http-equiv="Content-Security-Policy"]').forEach(node => node.remove());
  const csp = parsed.createElement('meta');
  csp.httpEquiv = 'Content-Security-Policy';
  csp.content = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'";
  parsed.head.prepend(csp);
  return '<!doctype html>' + parsed.documentElement.outerHTML;
}

function ReadOnlyDocument({ content }: { content: any }) {
  const json = useMemo(() => documentJson(content), [content]);
  const editor = useEditor({
    immediatelyRender: false,
    editable: false,
    extensions: [StarterKit, TaskList, TaskItem, TableNode, TableRowNode, TableCellNode, TableHeaderNode, TextStyle, FontFamily, Underline, TextAlign.configure({ types: ['heading', 'paragraph'] }), Image, Link.configure({ openOnClick: false }), Color.configure({ types: ['textStyle'] }), Highlight],
    content: json || '<p>This document has no readable content.</p>',
  }, [json]);
  useEffect(() => { if (editor) editor.setEditable(false); }, [editor]);
  if (!json) return <p className="text-sm text-muted-foreground">This document has no readable content.</p>;
  return <div className="document-editor-workspace saved-creation-document-preview"><EditorContent editor={editor}/></div>;
}

function PreviewQuiz({questions}: Pick<React.ComponentProps<typeof QuizViewer>, 'questions'>) {
  const [answers,setAnswers]=useState<Record<string,number>>({});
  return <QuizViewer questions={questions} answers={answers} onAnswer={(id,index)=>setAnswers(old=>({...old,[id]:index}))}/>;
}

function PreviewPlan({days}: Pick<React.ComponentProps<typeof StudyPlanViewer>, 'days'>) {
  const [done,setDone]=useState<string[]>([]);
  return <StudyPlanViewer days={days} completedTasks={done} onToggleTask={task=>setDone(old=>old.includes(task)?old.filter(x=>x!==task):[...old,task])}/>;
}

function KitPreview({ kit, initialTab = 'overview' }: { kit: StoredKit; initialTab?: 'overview' | 'plan' | 'flashcards' | 'exam' }) {
  const [tab, setTab] = useState<'overview' | 'plan' | 'flashcards' | 'exam'>(initialTab);
  useEffect(() => { setTab(initialTab); }, [initialTab]);
  const tabs = [
    { id: 'overview' as const, label: 'Overview' },
    { id: 'plan' as const, label: 'Plan' },
    { id: 'flashcards' as const, label: 'Flashcards' },
    { id: 'exam' as const, label: 'Exam' },
  ];
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-1 border-b border-border pb-2">{tabs.map(item => <button type="button" key={item.id} onClick={() => setTab(item.id)} className={tab === item.id ? 'rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground' : 'rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:bg-secondary'}>{item.label}</button>)}</div>
    <div className="max-h-[520px] overflow-y-auto pr-1">
      {tab === 'overview' && <div className="space-y-4"><div><h3 className="text-base font-semibold">{kit.title}</h3><p className="mt-1 text-sm text-muted-foreground">{kit.overview || 'Study kit overview'}</p></div>{kit.chapters.map((chapter, index) => <section key={chapter.id || index} className="rounded-lg border border-border p-3"><h4 className="text-sm font-semibold">{chapter.title}</h4>{chapter.summary && <p className="mt-1 text-sm text-muted-foreground">{chapter.summary}</p>}{chapter.keyPoints?.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{chapter.keyPoints.map((point, i) => <li key={i}>{point}</li>)}</ul>}</section>)}</div>}
      {tab === 'plan' && (kit.reviewPlan.length ? <PreviewPlan days={kit.reviewPlan}/> : <p className="text-sm text-muted-foreground">No study plan is available in this kit.</p>)}
      {tab === 'flashcards' && (kit.flashcards.length ? <FlashcardViewer cards={normalizeCards(kit.flashcards)} activityRef={kit.id}/> : <p className="text-sm text-muted-foreground">No flashcards are available in this kit.</p>)}
      {tab === 'exam' && (kit.questions.length ? <PreviewQuiz questions={kit.questions}/> : <p className="text-sm text-muted-foreground">No exam questions are available in this kit.</p>)}
    </div>
  </div>;
}

export default function SavedCreationPreview({ creation, onRepairType }: Props) {
  const [loaded, setLoaded] = useState<Loaded>({});
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const content = creation.content && typeof creation.content === 'object' ? creation.content : {};
    const token = getAccessToken();
    const authHeaders = { apikey: SUPABASE_ANON_KEY, ...(token ? { Authorization: 'Bearer ' + token } : {}) };
    const kitId = content.kitId || content.studyKitId || content.kit_id;
    const documentId = content.documentId || content.document_id;
    const fileId = content.fileId || content.file_id;
    const needsLoad = Boolean(kitId || documentId || fileId);
    if (!needsLoad) { setLoaded({}); setLoading(false); setFailed(false); return; }
    setLoading(true); setFailed(false); setLoaded({});
    const load = async () => {
      const result: Loaded = {};
      const embedded = (creation.type === 'flashcards' && cardsFrom(content).length)
        || (creation.type === 'quiz' && content.questions?.length)
        || (creation.type === 'plan' && content.reviewPlan?.length);
      if (kitId && !embedded) {
        const id = String(kitId);
        const local = (await loadKits()).find(item => item.id === id);
        if (local) result.kit = local;
        else {
          const response = await fetch(SUPABASE_URL + '/rest/v1/study_kits?id=eq.' + encodeURIComponent(id) + '&select=kit_data&limit=1', { headers: authHeaders });
          if (!response.ok) throw new Error('Could not load study kit');
          const rows = await response.json();
          const data = rows?.[0]?.kit_data;
          if (!data) throw new Error('Study kit not found');
          result.kit = data as StoredKit;
        }
      }
      if (documentId) {
        const response = await fetch(SUPABASE_URL + '/rest/v1/documents?id=eq.' + encodeURIComponent(String(documentId)) + '&select=id,title,content&limit=1', { headers: authHeaders });
        if (!response.ok) throw new Error('Could not load document');
        const rows = await response.json();
        if (!rows?.[0]) throw new Error('Document not found');
        result.document = rows[0];
      }
      if (fileId) {
        const response = await fetch(SUPABASE_URL + '/rest/v1/files?id=eq.' + encodeURIComponent(String(fileId)) + '&select=id,name,storage_path,type&limit=1', { headers: authHeaders });
        if (!response.ok) throw new Error('Could not load file');
        const rows = await response.json();
        const file = rows?.[0];
        if (!file) throw new Error('File not found');
        result.file = file;
        const signedResponse = await fetch(SUPABASE_URL + '/storage/v1/object/sign/user-files/' + String(file.storage_path).split('/').map(encodeURIComponent).join('/'), { method: 'POST', headers: { ...authHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 600 }) });
        const signed = await signedResponse.json();
        if (!signedResponse.ok) throw new Error('Could not sign file URL');
        const signedUrl = signed.signedURL?.startsWith('http') ? signed.signedURL : SUPABASE_URL + '/storage/v1' + signed.signedURL;
        const download = await fetch(signedUrl);
        if (!download.ok) throw new Error('Could not download file');
        const fileDescriptor = String(file.type || '') + ' ' + String(file.name || '');
        const isHtml = /html|interactive-html/i.test(fileDescriptor);
        if (isHtml) result.fileContent = await download.text();
        else if (/json/i.test(fileDescriptor) || /\.json$/i.test(String(file.name))) result.fileContent = await download.json();
        else result.fileContent = await download.text();
      }
      if (!cancelled) setLoaded(result);
    };
    load().catch(error => { console.error('[Flexus] Saved creation preview failed to load', error); if (!cancelled) setFailed(true); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [creation.id, creation.content, retry]);

  const content = creation.content && typeof creation.content === 'object' ? creation.content : {};
  const flashcards = cardsFrom(loaded.kit || loaded.fileContent || loaded.document?.content || content);
  const linkedFileKit = loaded.fileContent && typeof loaded.fileContent === 'object' && isFullKit(loaded.fileContent) ? normalizeKit(loaded.fileContent) : null;
  const kitPreview = loaded.kit || linkedFileKit;
  useEffect(() => {
    if (creation.type === 'document' && flashcards.length) onRepairType('flashcards', { ...content, flashcards });
  }, [creation.id, creation.type, flashcards.length]);

  if (loading) return <div className="saved-creation-preview-skeleton space-y-3" aria-label="Loading saved preview"><div/><div/><div/></div>;
  if (failed) return <div className="rounded-lg border border-border bg-card p-4"><p className="text-sm text-muted-foreground">This item could not be loaded</p><button type="button" onClick={() => setRetry(value => value + 1)} className="mt-2 rounded-md border border-border px-3 py-1.5 text-xs hover:bg-secondary">Retry</button></div>;

  if (kitPreview) return <div className="max-h-[560px] overflow-y-auto"><KitPreview kit={{ ...kitPreview, flashcards: kitPreview.flashcards.length ? kitPreview.flashcards : flashcards }} initialTab={creation.type === 'flashcards' ? 'flashcards' : creation.type === 'quiz' ? 'exam' : creation.type === 'plan' ? 'plan' : 'overview'}/></div>;
  if (creation.type === 'flashcards') return <div className="max-h-[560px] overflow-y-auto"><FlashcardViewer cards={normalizeCards(flashcards.length ? flashcards : content.flashcards || content.cards || [])} activityRef={content.kitId}/></div>;
  if (creation.type === 'quiz') return <div className="max-h-[560px] overflow-y-auto"><PreviewQuiz questions={(Array.isArray(content.questions) ? content.questions : Array.isArray(content) ? content : []).map((q: any, index: number) => ({ id: String(q?.id || index), prompt: String(q?.prompt || q?.question || ''), options: Array.isArray(q?.options) ? q.options.map(String) : [], answer: Number.isInteger(q?.answer) ? q.answer : Number(q?.correctAnswer) || 0, explanation: String(q?.explanation || q?.feedback || ''), difficulty: String(q?.difficulty || 'Practice') })).filter((q: any) => q.prompt && q.options.length)}/></div>;
  if (creation.type === 'plan') return <div className="max-h-[560px] overflow-y-auto"><PreviewPlan days={(Array.isArray(content.reviewPlan) ? content.reviewPlan : Array.isArray(content.days) ? content.days : Array.isArray(content) ? content : []).map((day: any, index: number) => ({ day: Number(day?.day) || index + 1, label: String(day?.label || day?.title || 'Study session'), focus: String(day?.focus || day?.topic || ''), tasks: Array.isArray(day?.tasks) ? day.tasks.map(String) : [], minutes: Number(day?.minutes) || 20 })).filter((day: any) => day.focus || day.tasks.length)}/></div>;
  const linkedHtml = Boolean(loaded.file && /html|interactive-html/i.test(String(loaded.file.type || '') + ' ' + String(loaded.file.name || '')));
  if (creation.type === 'interactive' || linkedHtml) {
    const html = typeof creation.content === 'string' ? creation.content : typeof loaded.fileContent === 'string' ? loaded.fileContent : '';
    if (!html.trim()) return <p className="text-sm text-muted-foreground">This item could not be loaded</p>;
    return <div className="interactive-material-shell overflow-hidden rounded-xl border border-border bg-background"><iframe title={creation.title} srcDoc={safeInteractiveHtml(html)} sandbox="allow-scripts" className="interactive-material-frame h-[560px] w-full bg-white"/></div>;
  }
  const doc = loaded.document?.content || content.document || content.content || content;
  if (documentJson(doc)) return <div className="max-h-[560px] overflow-y-auto rounded-lg border border-border bg-card p-4"><ReadOnlyDocument content={doc}/></div>;
  if (loaded.fileContent && typeof loaded.fileContent === 'object') {
    const jsonDoc = documentJson(loaded.fileContent);
    if (jsonDoc) return <div className="max-h-[560px] overflow-y-auto rounded-lg border border-border bg-card p-4"><ReadOnlyDocument content={jsonDoc}/></div>;
    return <pre className="max-h-[560px] overflow-auto rounded-lg border border-border bg-card p-4 text-xs leading-5">{JSON.stringify(loaded.fileContent, null, 2)}</pre>;
  }
  if (loaded.fileContent && typeof loaded.fileContent === 'string') return <pre className="max-h-[560px] overflow-auto rounded-lg border border-border bg-card p-4 whitespace-pre-wrap text-sm leading-6">{loaded.fileContent}</pre>;
  if (creation.type === 'document') return <p className="text-sm text-muted-foreground">This item could not be loaded</p>;
  return <p className="text-sm text-muted-foreground">This item could not be loaded</p>;
}
