import { useEffect, useRef, useState } from 'react';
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
import { Extension, Node as TiptapNode, mergeAttributes } from '@tiptap/core';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Highlighter, Image as ImageIcon, Link as LinkIcon, List, ListIndentDecrease, ListIndentIncrease, ListOrdered, Redo, Strikethrough, Underline as UnderlineIcon, Undo } from 'lucide-react';
import { getAccessToken } from '@/lib/auth';
import SelectionAIToolbar from '@/components/selection-ai-toolbar';

type DocumentRow = {
  id: string;
  title: string;
  content: unknown;
  updated_at: string;
  created_at: string;
};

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
  const [document, setDocument] = useState<DocumentRow | null>(null);
  const [title, setTitle] = useState('Untitled Document');
  const titleRef = useRef('Untitled Document');
  const [status, setStatus] = useState('Loading...');
  const [error, setError] = useState('');
  const [wordCountOpen, setWordCountOpen] = useState(false);
  const [wordCount, setWordCount] = useState({ pages: 1, words: 0, characters: 0, charactersNoSpaces: 0 });
  const readyRef = useRef(false);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit,
      SourceMetadata,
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
    onUpdate: () => setStatus('Unsaved changes'),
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
    void fetchDocument(id)
      .then((loaded) => {
        if (cancelled) return;
        setDocument(loaded);
        titleRef.current = loaded.title || 'Untitled Document';
        setTitle(titleRef.current);
        setStatus('Saved');
        readyRef.current = true;
      })
      .catch((loadError) => {
        if (cancelled) return;
        setError(loadError instanceof Error ? loadError.message : 'Could not load document.');
        setStatus('Error');
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (!editor || !document || !readyRef.current) return;
    editor.commands.setContent(getInitialContent(document.content), { emitUpdate: false });
  }, [editor, document]);

  const save = async () => {
    if (!editor || !document) return;
    setStatus('Saving...');
    try {
      await saveDocument(document.id, titleRef.current, editor.getJSON());
      setStatus('Saved');
    } catch (saveError) {
      setStatus('Error');
      setError(saveError instanceof Error ? saveError.message : 'Could not save document.');
    }
  };

  useEffect(() => {
    if (!editor || !document) return;
    const timer = window.setInterval(() => void save(), 30000);
    return () => window.clearInterval(timer);
  }, [editor, document]);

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
          <button type="button" className="document-editor-button" onClick={() => window.location.assign('/files')}>
            Back to Files
          </button>
        </div>
      </main>
    );
  }

  if (!editor || !document) return <main className="document-editor-loading">Loading document...</main>;

  return (
    <main className="document-editor-page">
      <header className="document-editor-header">
        <button type="button" className="document-editor-button" onClick={() => void save().then(() => window.location.assign('/files'))}>
          Back to Files
        </button>
        <input
          className="document-editor-title"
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
        <span className="document-editor-status">{status}</span>
      </header>

      <div className="document-editor-toolbar" role="toolbar" aria-label="Text formatting">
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
      </div>

      <section className="document-editor-workspace">
        <div className="document-editor-pages">
          {Array.from({ length: pageCount }, (_, index) => (
            <div key={index} className="document-editor-page-background">
              <span className="document-editor-page-number">{index + 1}</span>
            </div>
          ))}
          <div className="document-editor-layer">
            <EditorContent editor={editor} />
          </div>
        </div>
      </section>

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
    <SelectionAIToolbar />
    </main>
  );
}
