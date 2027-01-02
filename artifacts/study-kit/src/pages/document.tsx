import {StudyBox} from "@/components/workspace-ai"
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
import { Extension, Mark, Node as TiptapNode, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Highlighter, Image as ImageIcon, Link as LinkIcon, List, ListIndentDecrease, ListIndentIncrease, ListOrdered, Redo, Strikethrough, Underline as UnderlineIcon, Undo, Share2, MessageSquare, X, Check, XCircle } from 'lucide-react';
import { getAccessToken, getStoredUser } from '@/lib/auth';
import SelectionAIToolbar from '@/components/selection-ai-toolbar';

type DocumentRow = {
  id: string;
  title: string;
  content: unknown;
  owner_id: string;
  folder_id: string | null;
  updated_at: string;
  created_at: string;
};

type SharePerson = { user_id: string; display_name: string; email: string; role: 'owner' | 'viewer' | 'commenter' | 'editor'; is_owner: boolean };
type CommentRow = { id: string; document_id: string; author_id: string; author_name: string; body: string; anchor: { text?: string; from?: number; to?: number } | null; resolved: boolean; created_at: string; parent_id: string | null; mentioned_user_ids: string[] };
type SelectedQuote = { text: string; from: number; to: number };

type SupabaseApiErrorPayload = { message?: string; code?: string; details?: string | null; hint?: string | null };

class SupabaseApiError extends Error {
  code: string;
  details: string;
  hint: string;

  constructor(payload: SupabaseApiErrorPayload) {
    super(payload.message || 'The request could not be completed.');
    this.name = 'SupabaseApiError';
    this.code = payload.code || '';
    this.details = payload.details || '';
    this.hint = payload.hint || '';
  }
}

async function documentApi<T>(path: string, method = 'GET', body?: unknown, prefer?: string): Promise<T> {
  const token = getAccessToken();
  if (!token || !supabaseUrl || !anonKey) throw new Error('Document access is not configured.');
  const response = await fetch(supabaseUrl + path, {
    method,
    headers: { apikey: anonKey, Authorization: 'Bearer ' + token,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(prefer ? { Prefer: prefer } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as SupabaseApiErrorPayload;
    throw new SupabaseApiError(payload);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}


const FONT_FAMILIES = ['Arial', 'Times New Roman', 'Courier New', 'Georgia', 'Verdana'];
const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 64, 72, 96];
const FONT_SIZE_SET = new Set(FONT_SIZES);
const PAGE_HEIGHT = 1056;
const PAGE_PADDING = 96;
const PAGE_CONTENT_HEIGHT = PAGE_HEIGHT - PAGE_PADDING * 2;
const PAGE_GAP = 32;
const PAGE_STEP = PAGE_HEIGHT + PAGE_GAP;
const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

const FontSize = Extension.create({
  name: 'fontSize',
  addOptions() {
    return { types: ['textStyle'] };
  },
  addGlobalAttributes() {
    return [{
      types: this.options.types,
      attributes: {
        fontSize: {
          default: null,
          parseHTML: (element: HTMLElement) => element.style.fontSize || null,
          renderHTML: (attributes: { fontSize?: string | null }) =>
            attributes.fontSize ? { style: `font-size: ${attributes.fontSize}` } : {},
        },
      },
    }];
  },
  addCommands() {
    return {
      setFontSize: (size: string) => ({ chain }: { chain: () => any }) =>
        chain().setMark('textStyle', { fontSize: size }).run(),
      unsetFontSize: () => ({ chain }: { chain: () => any }) =>
        chain().setMark('textStyle', { fontSize: null }).removeEmptyTextStyle().run(),
    };
  },
});

const commentDecorationKey = new PluginKey<DecorationSet>('documentCommentDecorations');

const CommentDecorations = Extension.create({
  name: 'commentDecorations',
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: commentDecorationKey,
      state: {
        init: () => DecorationSet.empty,
        apply(transaction, previous, _oldState, newState) {
          const commentRows = transaction.getMeta(commentDecorationKey) as CommentRow[] | undefined;
          if (commentRows) {
            const decorations = commentRows.flatMap(comment => {
              const from = comment.anchor?.from;
              const to = comment.anchor?.to;
              if (comment.resolved || from == null || to == null || from < 1 || to <= from || to > newState.doc.content.size) return [];
              return [Decoration.inline(from, to, {
                class: 'document-comment-anchor',
                'data-comment-id': comment.id,
              })];
            });
            return DecorationSet.create(newState.doc, decorations);
          }
          return previous.map(transaction.mapping, newState.doc);
        },
      },
      props: {
        decorations(state) {
          return commentDecorationKey.getState(state) || DecorationSet.empty;
        },
      },
    })];
  },
});

const CommentAnchor = Mark.create({
  name: 'commentAnchor',
  inclusive: false,
  addAttributes() {
    return {
      commentId: {
        default: null,
        parseHTML: element => element.getAttribute('data-comment-id'),
        renderHTML: attributes => attributes.commentId ? { 'data-comment-id': attributes.commentId } : {},
      },
    };
  },
  parseHTML() { return [{ tag: 'span[data-comment-id]' }]; },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'document-comment-anchor' }), 0];
  },
});

const SuggestionChange = Mark.create({
  name: 'suggestionChange',
  inclusive: true,
  addAttributes() {
    return {
      suggestionId: {
        default: null,
        parseHTML: element => element.getAttribute('data-suggestion-id'),
        renderHTML: attributes => attributes.suggestionId ? { 'data-suggestion-id': attributes.suggestionId } : {},
      },
      kind: {
        default: 'insert',
        parseHTML: element => element.getAttribute('data-suggestion-kind') || 'insert',
        renderHTML: attributes => ({ 'data-suggestion-kind': attributes.kind || 'insert' }),
      },
    };
  },
  parseHTML() { return [{ tag: 'span[data-suggestion-id]' }]; },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'document-suggestion-change' }), 0];
  },
});

const SourceMetadata = Extension.create({
  name: 'sourceMetadata',
  addGlobalAttributes() {
    return [{ types: ['doc'], attributes: {
      sourceFileId: { default: null, parseHTML: element => element.getAttribute('data-source-file-id'), renderHTML: attributes => attributes.sourceFileId ? { 'data-source-file-id': attributes.sourceFileId } : {} },
      sourceFileName: { default: null, parseHTML: element => element.getAttribute('data-source-file-name'), renderHTML: attributes => attributes.sourceFileName ? { 'data-source-file-name': attributes.sourceFileName } : {} },
      sourceUrl: { default: null, parseHTML: element => element.getAttribute('data-source-url'), renderHTML: attributes => attributes.sourceUrl ? { 'data-source-url': attributes.sourceUrl } : {} },
    } }];
  },
});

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
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('li'); dom.className = 'document-task-item'; dom.dataset.type = 'taskItem';
      const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = node.attrs.checked === true; checkbox.setAttribute('aria-label', 'Mark task complete');
      const content = document.createElement('div'); content.className = 'document-task-content';
      const onChange = () => { const position = getPos(); if (typeof position === 'number') editor.view.dispatch(editor.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, checked: checkbox.checked })); };
      checkbox.addEventListener('change', onChange); dom.append(checkbox, content);
      return { dom, contentDOM: content, update(updated) { if (updated.type !== node.type) return false; checkbox.checked = updated.attrs.checked === true; node = updated; return true; }, destroy() { checkbox.removeEventListener('change', onChange); } };
    };
  },
});

const TableNode = TiptapNode.create({ name: 'table', group: 'block', content: 'tableRow+', parseHTML() { return [{ tag: 'table' }]; }, renderHTML({ HTMLAttributes }) { return ['table', mergeAttributes(HTMLAttributes, { class: 'document-table' }), ['tbody', 0]]; } });
const TableRowNode = TiptapNode.create({ name: 'tableRow', content: '(tableHeader|tableCell)+', parseHTML() { return [{ tag: 'tr' }]; }, renderHTML({ HTMLAttributes }) { return ['tr', HTMLAttributes, 0]; } });
const TableCellNode = TiptapNode.create({ name: 'tableCell', content: 'block+', isolating: true, parseHTML() { return [{ tag: 'td' }]; }, renderHTML({ HTMLAttributes }) { return ['td', mergeAttributes(HTMLAttributes, { class: 'document-table-cell' }), 0]; } });
const TableHeaderNode = TiptapNode.create({ name: 'tableHeader', content: 'block+', isolating: true, parseHTML() { return [{ tag: 'th' }]; }, renderHTML({ HTMLAttributes }) { return ['th', mergeAttributes(HTMLAttributes, { class: 'document-table-header' }), 0]; } });
declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    fontSize: {
      setFontSize: (size: string) => ReturnType;
      unsetFontSize: () => ReturnType;
    };
  }
}

const Indent = TextStyle.extend({
  name: 'indent',
  addAttributes() {
    return {
      ...this.parent?.(),
      indent: {
        default: 0,
        parseHTML: (element: HTMLElement) => {
          const value = Number(element.getAttribute('data-indent'));
          return Number.isInteger(value) && value >= 0 && value <= 8 ? value : 0;
        },
        renderHTML: (attributes: { indent?: number }) => {
          const value = attributes.indent || 0;
          return value > 0 ? { class: 'document-indent-' + value, 'data-indent': String(value) } : {};
        },
      },
    };
  },
});

async function fetchDocument(id: string): Promise<DocumentRow> {
  const token = getAccessToken();
  if (!token || !supabaseUrl || !anonKey) throw new Error('Document storage is not configured.');

  const response = await fetch(
    supabaseUrl + '/rest/v1/documents?id=eq.' + encodeURIComponent(id) + '&select=*',
    { headers: { apikey: anonKey, Authorization: 'Bearer ' + token } },
  );

  if (!response.ok) throw new Error('Could not load document.');
  const rows = (await response.json()) as DocumentRow[];
  if (!rows[0]) throw new Error('Document not found.');
  return rows[0];
}

async function saveDocument(documentId: string, title: string, content: unknown): Promise<void> {
  const token = getAccessToken();
  if (!token || !supabaseUrl || !anonKey) throw new Error('Document storage is not configured.');

  const response = await fetch(
    supabaseUrl + '/rest/v1/documents?id=eq.' + encodeURIComponent(documentId),
    {
      method: 'PATCH',
      headers: {
        apikey: anonKey,
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: title.trim() || 'Untitled Document',
        content,
        updated_at: new Date().toISOString(),
      }),
    },
  );

  if (!response.ok) throw new Error('Could not save document.');
}

function getInitialContent(content: unknown) {
  const isTipTapDocument = (value: unknown): value is { type: 'doc'; content: unknown[] } =>
    Boolean(value && typeof value === 'object' && (value as { type?: unknown }).type === 'doc' && Array.isArray((value as { content?: unknown }).content));

  if (isTipTapDocument(content)) return content;

  if (typeof content === 'string' && content.trim()) {
    try {
      const parsed: unknown = JSON.parse(content);
      if (isTipTapDocument(parsed)) return parsed;
      if (parsed && typeof parsed === 'object') {
        const wrapped = parsed as { document?: unknown; content?: unknown };
        if (isTipTapDocument(wrapped.document)) return wrapped.document;
        if (isTipTapDocument(wrapped.content)) return wrapped.content;
      }
    } catch {
      return '<p></p>';
    }
  }

  if (content && typeof content === 'object') {
    const wrapped = content as { document?: unknown; content?: unknown };
    if (isTipTapDocument(wrapped.document)) return wrapped.document;
    if (isTipTapDocument(wrapped.content)) return wrapped.content;
  }

  return '<p></p>';
}

function ToolbarButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="document-editor-toolbar-button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export default function DocumentPage({ params }: { params: { id: string } }) {
  const { id } = params;
  const [coachText,setCoachText]=useState<string|null>(null);
  const [document, setDocument] = useState<DocumentRow | null>(null);
  const [title, setTitle] = useState('Untitled Document');
  const titleRef = useRef('Untitled Document');
  const [status, setStatus] = useState('Loading...');
  const [error, setError] = useState('');
  const [wordCountOpen, setWordCountOpen] = useState(false);
  const [wordCount, setWordCount] = useState({ pages: 1, words: 0, characters: 0, charactersNoSpaces: 0 });
  const [role, setRole] = useState<'owner' | 'viewer' | 'commenter' | 'editor'>('owner');
  const [permissionsLoaded, setPermissionsLoaded] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareEmail, setShareEmail] = useState('');
  const [shareError, setShareError] = useState('');
  const [shareErrorDetail, setShareErrorDetail] = useState('');
  const [shareBusy, setShareBusy] = useState(false);
  const [people, setPeople] = useState<SharePerson[]>([]);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentBody, setCommentBody] = useState('');
  const [selectedQuote, setSelectedQuote] = useState<SelectedQuote | null>(null);
  const [commentError, setCommentError] = useState('');
  const [suggestingMode, setSuggestingMode] = useState(false);
  const [hasSelectedSuggestion, setHasSelectedSuggestion] = useState(false);
  const [replyToId, setReplyToId] = useState<string | null>(null);
  const [mentionedUserIds, setMentionedUserIds] = useState<string[]>([]);
  const currentUser = getStoredUser();
  const canEdit = role === 'owner' || role === 'editor';
  const canComment = role === 'owner' || role === 'editor' || role === 'commenter';
  const readyRef = useRef(false);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit,
      SourceMetadata,
      CommentAnchor,
      CommentDecorations,
      SuggestionChange,
      TaskList,
      TaskItem,
      TableNode,
      TableRowNode,
      TableCellNode,
      TableHeaderNode,
      TextStyle,
      FontFamily,
      FontSize,
      Underline,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Image,
      Link.configure({ openOnClick: false, autolink: true }),
      Color.configure({ types: ['textStyle'] }),
      Highlight.configure({ multicolor: true }),
      Indent,
    ],
    content: '<p></p>',
    editable: false,
    onUpdate: () => setStatus('Unsaved changes'),
    onSelectionUpdate: ({ editor: activeEditor }) => setHasSelectedSuggestion(activeEditor.isActive('suggestionChange')),
  });

  const [pageCount, setPageCount] = useState(1);

  useEffect(() => {
    if (!editor) return;
    let frame = 0;
    const measurePages = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const root = editor.view.dom;
        const rootRect = root.getBoundingClientRect();
        const blocks = Array.from(root.children).filter((node): node is HTMLElement => node instanceof HTMLElement);
        blocks.forEach((node) => { node.style.marginTop = ''; });

        let pageEnd = PAGE_CONTENT_HEIGHT;
        let maxBottom = 0;
        const hasVisibleContent = (node: HTMLElement) =>
          Boolean(node.textContent?.trim()) || Boolean(node.querySelector('img, table, iframe, video, canvas'));
        const contentBlocks = blocks.filter(hasVisibleContent);

        for (const node of contentBlocks) {
          const rect = node.getBoundingClientRect();
          const top = rect.top - rootRect.top;
          let bottom = rect.bottom - rootRect.top;

          if (bottom > pageEnd + 0.5 && top < pageEnd) {
            const nextPageStart = pageEnd + PAGE_STEP - PAGE_CONTENT_HEIGHT;
            const gap = nextPageStart - top;
            if (gap > 0) node.style.marginTop = gap + 'px';
            bottom = node.getBoundingClientRect().bottom - rootRect.top;
            pageEnd += PAGE_STEP;
          } else if (top >= pageEnd) {
            pageEnd = Math.floor(top / PAGE_STEP) * PAGE_STEP + PAGE_CONTENT_HEIGHT;
          }

          maxBottom = Math.max(maxBottom, bottom);
        }

        const measuredPages = maxBottom <= PAGE_CONTENT_HEIGHT
          ? 1
          : Math.ceil((maxBottom - PAGE_CONTENT_HEIGHT) / PAGE_STEP) + 1;
        setPageCount(Math.max(1, measuredPages));
      });
    };

    measurePages();
    const observer = new ResizeObserver(measurePages);
    observer.observe(editor.view.dom);
    editor.on('update', measurePages);
    return () => {
      cancelAnimationFrame(frame);
      editor.off('update', measurePages);
      observer.disconnect();
    };
  }, [editor, document]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const loaded = await fetchDocument(id);
        const access = await documentApi<SharePerson[]>('/rest/v1/rpc/get_document_share_details', 'POST', { p_document_id: id });
        if (cancelled) return;
        setPeople(access || []);
        const isOwner = loaded.owner_id === currentUser?.id;
        const myAccess = access.find(person => person.user_id === currentUser?.id);
        setRole(isOwner ? 'owner' : (myAccess?.role || 'viewer'));
        setPermissionsLoaded(true);
        setDocument(loaded);
        titleRef.current = loaded.title || 'Untitled Document';
        setTitle(titleRef.current);
        setStatus('Saved');
        readyRef.current = true;
        const loadedComments = await documentApi<CommentRow[]>('/rest/v1/rpc/get_document_comments', 'POST', { p_document_id: id });
        if (!cancelled) setComments(loadedComments || []);
      } catch (loadError) {
        if (cancelled) return;
        setError(loadError instanceof Error ? loadError.message : 'Could not load document.');
        setStatus('Error');
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [id, currentUser?.id]);

  useEffect(() => {
    if (!editor || !document || !readyRef.current) return;
    editor.commands.setContent(getInitialContent(document.content), { emitUpdate: false });
  }, [editor, document]);

  useEffect(() => {
    if (!editor) return;
    editor.view.dispatch(editor.state.tr.setMeta(commentDecorationKey, comments));
  }, [editor, comments, document]);

  const save = async () => {
    if (!editor || !document || !canEdit || !permissionsLoaded) return false;
    setStatus('Saving...');
    try {
      await saveDocument(document.id, titleRef.current, editor.getJSON());
      setStatus('Saved');
      return true;
    } catch (saveError) {
      setStatus('Error');
      setError(saveError instanceof Error ? saveError.message : 'Could not save document.');
      return false;
    }
  };

  useEffect(() => {
    if (!editor || !document) return;
    const timer = window.setInterval(() => void save(), 30000);
    return () => window.clearInterval(timer);
  }, [editor, document, canEdit, permissionsLoaded]);

  useEffect(() => {
    if (!editor || !permissionsLoaded) return;
    editor.setEditable(canEdit);
  }, [editor, permissionsLoaded, canEdit]);


  const refreshPeople = async () => {
    const access = await documentApi<SharePerson[]>('/rest/v1/rpc/get_document_share_details', 'POST', { p_document_id: id });
    setPeople(access || []);
    const myAccess = access.find(person => person.user_id === currentUser?.id);
    setRole(document?.owner_id === currentUser?.id ? 'owner' : (myAccess?.role || 'viewer'));
  };

  const addPerson = async () => {
    const email = shareEmail.trim();
    if (!email || !currentUser?.id || role !== 'owner') return;
    let shareStage = 'email lookup';
    setShareBusy(true);
    setShareError('');
    setShareErrorDetail('');
    try {
      const matches = await documentApi<Array<{ id: string; display_name: string }>>('/rest/v1/rpc/lookup_flexus_user_by_email', 'POST', { p_email: email });
      if (!matches?.length) { setShareError('No Flexus account found for that email'); return; }
      if (matches[0].id === currentUser.id) { setShareError('You are already the owner of this document'); return; }
      shareStage = 'insert document share';
      await documentApi('/rest/v1/document_shares?select=*', 'POST', {
        document_id: id, owner_id: currentUser.id, shared_with_user_id: matches[0].id, role: 'commenter',
      }, 'return=representation');
      setShareEmail('');
      shareStage = 'refresh shared people';
      await refreshPeople();
    } catch (shareFailure) {
      const supabaseError = shareFailure instanceof SupabaseApiError ? shareFailure : null;
      const diagnostic = {
        stage: shareStage,
        message: shareFailure instanceof Error ? shareFailure.message : String(shareFailure),
        code: supabaseError?.code || '',
        details: supabaseError?.details || '',
        hint: supabaseError?.hint || '',
      };
      console.error('[Flexus] Document sharing failed', diagnostic);
      setShareError('Could not update document sharing. Please try again.');
      setShareErrorDetail([diagnostic.code, diagnostic.message].filter(Boolean).join(': '));
    } finally { setShareBusy(false); }
  };

  const removePerson = async (person: SharePerson) => {
    if (role !== 'owner' || person.is_owner) return;
    setShareBusy(true); setShareError('');
    try {
      await documentApi('/rest/v1/document_shares?document_id=eq.' + encodeURIComponent(id) + '&shared_with_user_id=eq.' + encodeURIComponent(person.user_id), 'DELETE');
      await refreshPeople();
    } catch { setShareError('Could not remove this person’s access.'); }
    finally { setShareBusy(false); }
  };

  const updatePersonRole = async (person: SharePerson, nextRole: string) => {
    if (role !== 'owner' || person.is_owner) return;
    if (nextRole === 'remove') { await removePerson(person); return; }
    setShareBusy(true); setShareError('');
    try {
      await documentApi('/rest/v1/document_shares?document_id=eq.' + encodeURIComponent(id) + '&shared_with_user_id=eq.' + encodeURIComponent(person.user_id), 'PATCH', { role: nextRole });
      await refreshPeople();
    } catch { setShareError('Could not change this person’s access.'); }
    finally { setShareBusy(false); }
  };

  const addComment = async () => {
    if (!currentUser?.id || !commentBody.trim() || !canComment) return;
    setCommentError('');
    try {
      const created = await documentApi<CommentRow[]>('/rest/v1/document_comments?select=*', 'POST', {
        document_id: id, author_id: currentUser.id, body: commentBody.trim(),
        anchor: selectedQuote && !replyToId ? { text: selectedQuote.text, from: selectedQuote.from, to: selectedQuote.to } : null,
        parent_id: replyToId,
        mentioned_user_ids: mentionedUserIds,
      }, 'return=representation');
      setCommentBody(''); setSelectedQuote(null); setReplyToId(null); setMentionedUserIds([]);
      const updated = await documentApi<CommentRow[]>('/rest/v1/rpc/get_document_comments', 'POST', { p_document_id: id });
      setComments(updated || []);
    } catch { setCommentError('Could not add your comment. Please try again.'); }
  };

  const resolveComment = async (comment: CommentRow) => {
    try {
      await documentApi('/rest/v1/document_comments?id=eq.' + encodeURIComponent(comment.id), 'PATCH', { resolved: true });
      setComments(previous => previous.map(item => item.id === comment.id ? { ...item, resolved: true } : item));
    } catch { setCommentError('Could not resolve this comment.'); }
  };

  const toggleSuggestingMode = () => {
    if (!editor) return;
    if (suggestingMode) {
      editor.chain().focus().unsetMark('suggestionChange').run();
      setSuggestingMode(false);
      return;
    }
    const cursor = editor.state.selection.to;
    editor.chain().focus().setTextSelection(cursor).setMark('suggestionChange', {
      suggestionId: crypto.randomUUID(),
      kind: 'insert',
    }).run();
    setSuggestingMode(true);
  };

  const resolveSelectedSuggestion = (decision: 'accept' | 'reject') => {
    if (!editor) return;
    const attrs = editor.getAttributes('suggestionChange') as { suggestionId?: string; kind?: 'insert' | 'delete' };
    if (!attrs.suggestionId || !attrs.kind) return;
    const markType = editor.schema.marks.suggestionChange;
    const ranges: Array<{ from: number; to: number }> = [];
    editor.state.doc.descendants((node, position) => {
      if (!node.isText) return;
      if (node.marks.some(mark => mark.type === markType && mark.attrs.suggestionId === attrs.suggestionId)) {
        ranges.push({ from: position, to: position + node.nodeSize });
      }
    });
    if (!ranges.length) return;
    let transaction = editor.state.tr;
    for (const range of ranges.reverse()) {
      const shouldDelete = (decision === 'accept' && attrs.kind === 'delete')
        || (decision === 'reject' && attrs.kind === 'insert');
      transaction = shouldDelete
        ? transaction.delete(range.from, range.to)
        : transaction.removeMark(range.from, range.to, markType);
    }
    editor.view.dispatch(transaction);
  };

  useEffect(() => {
    if (!editor || !suggestingMode || !canEdit) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Backspace' && event.key !== 'Delete') return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const selection = editor.state.selection;
      let from = selection.from;
      let to = selection.to;
      if (selection.empty) {
        if (event.key === 'Backspace') from = Math.max(1, from - 1);
        else to = Math.min(editor.state.doc.content.size - 1, to + 1);
      }
      if (from >= to) return;
      const selectedText = editor.state.doc.textBetween(from, to, '');
      if (!selectedText || editor.state.doc.rangeHasMark(from, to, editor.schema.marks.suggestionChange)) return;
      event.preventDefault();
      editor.chain().focus().setTextSelection({ from, to }).setMark('suggestionChange', {
        suggestionId: crypto.randomUUID(),
        kind: 'delete',
      }).setTextSelection(from).run();
    };
    editor.view.dom.addEventListener('keydown', onKeyDown, true);
    return () => editor.view.dom.removeEventListener('keydown', onKeyDown, true);
  }, [editor, suggestingMode, canEdit]);

  const updateWordCount = () => {
    if (!editor) return;
    const text = editor.getText();
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    const characters = text.length;
    const charactersNoSpaces = text.replace(/\s/g, '').length;
    const pages = pageCount;
    setWordCount({ pages, words, characters, charactersNoSpaces });
  };

  useEffect(() => {
    if (!editor) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'c') {
        event.preventDefault();
        updateWordCount();
        setWordCountOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editor, pageCount]);

  const insertLink = () => {
    const url = window.prompt('Enter a URL');
    if (!url) return;
    editor?.chain().focus().setLink({ href: url }).run();
  };

  const insertImage = () => {
    const url = window.prompt('Enter an image URL');
    if (!url) return;
    editor?.chain().focus().setImage({ src: url }).run();
  };

  const changeFontFamily = (family: string) => {
    if (!FONT_FAMILIES.includes(family)) return;
    editor?.chain().focus().setFontFamily(family).run();
  };

  const changeFontSize = (value: string) => {
    const size = Number(value);
    if (!FONT_SIZE_SET.has(size)) return;
    editor?.chain().focus().setFontSize(size + 'px').run();
  };

  const changeIndent = (delta: number) => {
    if (!editor) return;
    const current = Number(editor.getAttributes('indent').indent || 0);
    const next = Math.max(0, Math.min(8, current + delta));
    editor.chain().focus().setMark('indent', { indent: next }).run();
  };

  if (status === 'Error' && !document) {
    return (
      <main className="document-editor-error">
        <div>
          <p>{error || 'Could not open this document.'}</p>
          <button type="button" className="document-editor-button" onClick={() => window.location.assign('/dashboard')}>
            Back to Dashboard
          </button>
        </div>
      </main>
    );
  }

  if (!editor || !document) return <main className="document-editor-loading">Loading document...</main>;

  return (
    <main className="document-editor-page">
      <header className="document-editor-header">
        <button type="button" className="document-editor-button" onClick={() => void save().then(() => window.location.assign('/dashboard'))}>
          Back to Dashboard
        </button>
        <input
          className="document-editor-title"
          disabled={!canEdit}
          value={title}
          aria-label="Document title"
          onChange={(event) => {
            titleRef.current = event.target.value;
            setTitle(event.target.value);
            setStatus('Unsaved changes');
          }}
          onBlur={() => void save()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
        {role !== 'owner' && <span className="document-editor-role">{role[0].toUpperCase() + role.slice(1)}</span>}
        <button type="button" className="document-editor-button document-editor-header-action document-editor-comments-button" onClick={() => { if (canComment) { const { from, to, empty } = editor.state.selection; const text = empty ? '' : editor.state.doc.textBetween(from, to, ' ').trim(); if (text) setSelectedQuote({ text, from, to }); } setReplyToId(null); setCommentsOpen(true); }}><MessageSquare size={14}/> <span>Comments</span></button>
        <button type="button" className="document-editor-button document-editor-header-action document-editor-share-button" onClick={() => { setShareError(''); setShareOpen(true); }}><Share2 size={14}/> <span>Share</span></button>
        <span className="document-editor-status">{status}</span>
      </header>

      {canEdit && <div className="document-editor-toolbar" role="toolbar" aria-label="Text formatting">
        <select
          className="document-editor-select"
          aria-label="Font family"
          defaultValue="Arial"
          onChange={(event) => changeFontFamily(event.target.value)}
        >
          {FONT_FAMILIES.map((family) => <option key={family} value={family}>{family}</option>)}
        </select>

        <input
          className="document-editor-font-size"
          aria-label="Font size"
          type="number"
          min="8"
          max="96"
          list="document-font-sizes"
          defaultValue="16"
          onChange={(event) => changeFontSize(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') changeFontSize(event.currentTarget.value);
          }}
        />
        <datalist id="document-font-sizes">
          {FONT_SIZES.map((size) => <option key={size} value={size} />)}
        </datalist>

        <span className="document-editor-separator" />
        <button type="button" className={`document-editor-button document-suggest-mode-button ${suggestingMode ? 'is-active' : ''}`} aria-pressed={suggestingMode} onClick={toggleSuggestingMode}>{suggestingMode ? 'Suggesting' : 'Editing'}</button>
        {hasSelectedSuggestion && <>
          <button type="button" className="document-editor-button" onClick={() => resolveSelectedSuggestion('accept')}><Check size={14}/> Accept</button>
          <button type="button" className="document-editor-button" onClick={() => resolveSelectedSuggestion('reject')}><XCircle size={14}/> Reject</button>
        </>}
        <span className="document-editor-separator" />

        <span><button type="button" className="document-editor-button whitespace-nowrap text-primary" onClick={()=>{const {from,to}=editor.state.selection;setCoachText((from===to?editor.getText():editor.state.doc.textBetween(from,to," ")).slice(0,7500))}}>Ask Flexus</button></span>
        <ToolbarButton label="Bold" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}><strong>B</strong></ToolbarButton>
        <ToolbarButton label="Italic" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}><em>I</em></ToolbarButton>
        <ToolbarButton label="Underline" active={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleUnderline().run()}><UnderlineIcon size={17} strokeWidth={2.2} /></ToolbarButton>
        <ToolbarButton label="Strikethrough" active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough size={17} /></ToolbarButton>

        <span className="document-editor-separator" />

        <label className="document-editor-color-control" title="Text color" aria-label="Text color">
          <span className="document-editor-text-color-icon">A</span>
          <input type="color" aria-label="Text color" defaultValue="#000000" onChange={(event) => editor.chain().focus().setColor(event.target.value).run()} />
        </label>
        <label className="document-editor-color-control" title="Highlight color" aria-label="Highlight color">
          <Highlighter size={17} />
          <input type="color" aria-label="Highlight color" defaultValue="#fff59d" onChange={(event) => editor.chain().focus().toggleHighlight({ color: event.target.value }).run()} />
        </label>

        <span className="document-editor-separator" />

        <ToolbarButton label="Align left" active={editor.isActive({ textAlign: 'left' })} onClick={() => editor.chain().focus().setTextAlign('left').run()}><AlignLeft size={17} /></ToolbarButton>
        <ToolbarButton label="Align center" active={editor.isActive({ textAlign: 'center' })} onClick={() => editor.chain().focus().setTextAlign('center').run()}><AlignCenter size={17} /></ToolbarButton>
        <ToolbarButton label="Align right" active={editor.isActive({ textAlign: 'right' })} onClick={() => editor.chain().focus().setTextAlign('right').run()}><AlignRight size={17} /></ToolbarButton>
        <ToolbarButton label="Align justify" active={editor.isActive({ textAlign: 'justify' })} onClick={() => editor.chain().focus().setTextAlign('justify').run()}><AlignJustify size={17} /></ToolbarButton>

        <span className="document-editor-separator" />

        <ToolbarButton label="Bullet list" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}><List size={17} /></ToolbarButton>
        <ToolbarButton label="Numbered list" active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered size={17} /></ToolbarButton>
        <ToolbarButton label="Indent" onClick={() => changeIndent(1)}><ListIndentIncrease size={17} /></ToolbarButton>
        <ToolbarButton label="Outdent" onClick={() => changeIndent(-1)}><ListIndentDecrease size={17} /></ToolbarButton>

        <span className="document-editor-separator" />

        <ToolbarButton label="Insert link" onClick={insertLink}><LinkIcon size={17} /></ToolbarButton>
        <ToolbarButton label="Insert image" onClick={insertImage}><ImageIcon size={17} /></ToolbarButton>

        <span className="document-editor-separator" />

        <ToolbarButton label="Undo" onClick={() => editor.chain().focus().undo().run()}><Undo size={17} /></ToolbarButton>
        <ToolbarButton label="Redo" onClick={() => editor.chain().focus().redo().run()}><Redo size={17} /></ToolbarButton>
      </div>}

      <section className="document-editor-workspace">
        <div className="document-editor-pages">
          {Array.from({ length: pageCount }, (_, index) => (
            <div key={index} className="document-editor-page-background">
              <span className="document-editor-page-number">{index + 1}</span>
            </div>
          ))}
          <div className="document-editor-layer">
            <div><EditorContent editor={editor} /></div>
          </div>
        </div>
      </section>


      {coachText!==null && createPortal(
        <div className="document-share-overlay" role="dialog" aria-label="Document study assistant">
          <div className="w-full max-w-lg max-h-[85dvh] overflow-auto rounded-2xl bg-background p-4">
            <div className="mb-3 flex items-center gap-3"><p className="flex-1 text-xs text-muted-foreground">Uses your selection or the first 7,500 characters of this document when you ask.</p><button type="button" onClick={()=>setCoachText(null)}>Close</button></div>
            <StudyBox beforeDraft={save} title={title} context={title+"\n"+coachText} label="Summarize notes" prompt="Summarize my notes and give me three review questions. If no notes are available, ask me for them."/>
          </div>
        </div>,window.document.body)}
      {shareOpen && createPortal(
        <div className="document-share-overlay" role="dialog" aria-modal="true" aria-labelledby="document-share-title">
          <div className="document-share-dialog">
            <div className="flex items-center justify-between gap-3"><h2 id="document-share-title" className="font-serif text-xl">Share {title || 'Untitled Document'}</h2><button type="button" className="document-editor-icon-button" onClick={() => setShareOpen(false)} aria-label="Close sharing dialog"><X size={17}/></button></div>
            {role === 'owner' && <div className="mt-5 flex gap-2"><input type="email" value={shareEmail} onChange={event => setShareEmail(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void addPerson(); }} placeholder="Add people by email" className="min-w-0 flex-1 rounded-lg border border-input bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"/><button type="button" disabled={shareBusy || !shareEmail.trim()} onClick={() => void addPerson()} className="document-editor-button document-share-add-button">{shareBusy ? 'Adding…' : 'Add'}</button></div>}
            {shareError && <div className="mt-2" role="alert"><p className="text-xs text-red-400">{shareError}</p>{shareErrorDetail && <p className="mt-1 text-xs text-muted-foreground">{shareErrorDetail}</p>}</div>}
            <h3 className="mt-6 text-xs font-semibold uppercase tracking-wide text-muted-foreground">People with access</h3>
            <div className="mt-3 space-y-3">{people.map(person => <div key={person.user_id} className="flex items-center gap-3 border-b border-border pb-3 last:border-0"><div className="min-w-0 flex-1">{person.display_name?.trim() ? <><p className="truncate text-sm font-medium">{person.display_name}{person.is_owner ? ' (you)' : ''}</p><p className="truncate text-xs text-muted-foreground">{person.email}</p></> : <p className="truncate text-sm font-medium">{person.email}{person.is_owner ? ' (you)' : ''}</p>}</div>{role === 'owner' && !person.is_owner ? <select aria-label={'Role for ' + person.display_name} value={person.role} disabled={shareBusy} onChange={event => void updatePersonRole(person, event.target.value)} className="rounded-md border border-input bg-background px-2 py-1.5 text-xs"><option value="viewer">Viewer</option><option value="commenter">Commenter</option><option value="editor">Editor</option><option value="remove">Remove access</option></select> : <span className="text-xs text-muted-foreground">{person.is_owner ? 'Owner' : person.role[0].toUpperCase() + person.role.slice(1)}</span>}</div>)}{people.length === 0 && <p className="text-sm text-muted-foreground">Only you have access to this document.</p>}</div>
            <p className="mt-3 text-xs text-muted-foreground">New people are added as Commenters so they can leave comments. Change someone to Viewer if you want read-only access.</p><div className="mt-5 flex justify-end"><button type="button" className="document-editor-button" onClick={() => setShareOpen(false)}>Done</button></div>
          </div>
        </div>,
        window.document.body
      )}
      {commentsOpen && <aside className="document-comments-panel" aria-label="Document comments">
        <div className="flex items-center justify-between border-b border-border pb-3"><h2 className="font-semibold">Comments</h2><button type="button" className="document-editor-icon-button" onClick={() => setCommentsOpen(false)} aria-label="Close comments"><X size={17}/></button></div>
        {role === 'viewer' && <p className="mt-3 rounded-lg border border-border bg-secondary/50 p-3 text-xs text-muted-foreground">You have Viewer access, which is read-only. Ask the document owner to change your role to Commenter to add comments.</p>}
        {selectedQuote && !replyToId && <div className="mt-3 rounded-lg border border-border bg-secondary/50 p-3 text-xs text-muted-foreground">“{selectedQuote.text}”</div>}
        <div className="mt-4 flex-1 space-y-3 overflow-y-auto">{comments.filter(comment => !comment.parent_id && !comment.resolved).map(comment => <article key={comment.id} className="rounded-lg border border-border bg-card p-3"><div className="flex items-start justify-between gap-2"><div><p className="text-xs font-semibold">{comment.author_name}</p><p className="mt-0.5 text-[10px] text-muted-foreground">{new Date(comment.created_at).toLocaleString()}</p></div>{canComment && <button type="button" className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => void resolveComment(comment)}>Resolve</button>}</div>{comment.anchor?.text && <p className="mt-2 border-l-2 border-primary/50 pl-2 text-[11px] text-muted-foreground">{comment.anchor.text}</p>}<p className="mt-2 whitespace-pre-wrap text-sm">{comment.body}</p>{(comment.mentioned_user_ids || []).length > 0 && <p className="mt-2 text-[10px] text-muted-foreground">Tagged: {people.filter(person => comment.mentioned_user_ids.includes(person.user_id)).map(person => person.display_name || person.email).join(', ')}</p>}{comments.filter(reply => reply.parent_id === comment.id && !reply.resolved).map(reply => <div key={reply.id} className="mt-3 border-l-2 border-border pl-3"><p className="text-xs font-semibold">{reply.author_name}</p><p className="mt-1 whitespace-pre-wrap text-sm">{reply.body}</p></div>)}{canComment && <button type="button" className="mt-3 text-xs font-medium text-primary hover:underline" onClick={() => { setReplyToId(comment.id); setSelectedQuote(null); setCommentBody(''); }}>Reply</button>}</article>)}{comments.filter(comment => !comment.parent_id && !comment.resolved).length === 0 && <p className="py-8 text-center text-xs text-muted-foreground">No open comments.</p>}</div>
        {canComment && <div className="mt-4 border-t border-border pt-3">{replyToId && <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground"><span>Replying to {comments.find(comment => comment.id === replyToId)?.author_name || 'comment'}</span><button type="button" onClick={() => setReplyToId(null)} className="text-primary">Cancel</button></div>}<textarea value={commentBody} onChange={event => setCommentBody(event.target.value)} rows={3} placeholder={replyToId ? "Write a reply…" : "Add a comment…"} className="w-full resize-y rounded-lg border border-input bg-background p-3 text-sm outline-none focus:border-primary"/><div className="mt-2 flex items-center gap-2"><select aria-label="Tag a collaborator" value="" onChange={event => { const value = event.target.value; if (value) setMentionedUserIds(previous => previous.includes(value) ? previous : [...previous, value]); }} className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-2 text-xs"><option value="">Tag people…</option>{people.filter(person => !mentionedUserIds.includes(person.user_id)).map(person => <option key={person.user_id} value={person.user_id}>{person.display_name || person.email}</option>)}</select><button type="button" disabled={!commentBody.trim()} onClick={() => void addComment()} className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">{replyToId ? 'Reply' : 'Comment'}</button></div>{mentionedUserIds.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{people.filter(person => mentionedUserIds.includes(person.user_id)).map(person => <button key={person.user_id} type="button" onClick={() => setMentionedUserIds(previous => previous.filter(userId => userId !== person.user_id))} className="rounded-full bg-secondary px-2 py-1 text-[10px] text-foreground">{person.display_name || person.email} ×</button>)}</div>}{commentError && <p className="mt-2 text-xs text-red-400">{commentError}</p>}</div>}
      </aside>}
      {wordCountOpen && (
        <div className="document-word-count-overlay" role="dialog" aria-modal="true" aria-labelledby="document-word-count-title">
          <div className="document-word-count-modal">
            <h2 id="document-word-count-title">Word Count</h2>
            <div className="document-word-count-row"><span>Pages</span><strong>{wordCount.pages}</strong></div>
            <div className="document-word-count-row"><span>Words</span><strong>{wordCount.words}</strong></div>
            <div className="document-word-count-row"><span>Characters</span><strong>{wordCount.characters}</strong></div>
            <div className="document-word-count-row"><span>Characters excluding spaces</span><strong>{wordCount.charactersNoSpaces}</strong></div>
            <div className="document-word-count-actions">
              <button type="button" onClick={() => setWordCountOpen(false)}>Cancel</button>
              <button type="button" onClick={() => setWordCountOpen(false)}>OK</button>
            </div>
          </div>
        </div>
      )}
    <SelectionAIToolbar canComment={canComment} onComment={(selectedText) => { if (!editor) return; const { from, to } = editor.state.selection; setSelectedQuote({ text: selectedText, from, to }); setReplyToId(null); setCommentsOpen(true); setCommentBody(''); }} />
    </main>
  );
}
