"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { BubbleMenu } from "@tiptap/react/menus";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { CharacterCount, Placeholder } from "@tiptap/extensions";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import Highlight from "@tiptap/extension-highlight";
import { TableKit } from "@tiptap/extension-table";
import TextAlign from "@tiptap/extension-text-align";
import Typography from "@tiptap/extension-typography";
import ImageExt from "@tiptap/extension-image";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  Code,
  Highlighter,
  ImagePlus,
  Italic,
  Lightbulb,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Mic,
  MicOff,
  Minus,
  Redo2,
  Replace,
  Search,
  Sparkles,
  Strikethrough,
  Table2,
  Trash2,
  Underline as UnderlineIcon,
  Undo2,
  X,
} from "lucide-react";
import { CalloutBlock, type CalloutTone } from "@/lib/tiptap-callout";
import {
  compressImageFileToDataUrl,
  markdownToTipTapDoc,
  type NoteFontFamily,
  type NoteFontSize,
  type NotePaperRuling,
  type NotePaperTone,
  type NoteSheetWidth,
} from "@/lib/personal-notes-utils";

type WriterPadEditorProps = {
  noteId: string;
  docVersion: number;
  initialDoc: Record<string, unknown>;
  paperTone: NotePaperTone;
  paperRuling: NotePaperRuling;
  fontFamily: NoteFontFamily;
  fontSize: NoteFontSize;
  sheetWidth: NoteSheetWidth;
  editable?: boolean;
  embedded?: boolean;
  placeholder?: string;
  onContentChange: (doc: Record<string, unknown>, text: string, wordCount: number) => void;
  onSendToTodo?: (selectedText: string) => Promise<void>;
  onJumpReady?: (jumpToHeading: (headingIndex: number) => void) => void;
  externalInsertRef?: MutableRefObject<((markdownSnippet: string) => void) | null>;
  headerSlot?: React.ReactNode;
  footerSlot?: React.ReactNode;
};

type HighlighterColor = {
  label: string;
  color: string;
  swatchClass: string;
};

const HIGHLIGHT_SWATCHES: HighlighterColor[] = [
  { label: "Yellow", color: "#fef08a", swatchClass: "bg-yellow-200 border-yellow-400" },
  { label: "Lavender", color: "#e9d5ff", swatchClass: "bg-purple-200 border-purple-400" },
  { label: "Mint", color: "#bbf7d0", swatchClass: "bg-emerald-200 border-emerald-400" },
  { label: "Sky", color: "#bae6fd", swatchClass: "bg-sky-200 border-sky-400" },
  { label: "Rose", color: "#fecdd3", swatchClass: "bg-rose-200 border-rose-400" },
];

type SlashCommandSpec = {
  id: string;
  label: string;
  hint: string;
  keywords: string;
  run: (editor: Editor, helpers: { triggerImagePick: () => void }) => void;
};

const SLASH_COMMANDS: SlashCommandSpec[] = [
  {
    id: "h1",
    label: "Heading 1",
    hint: "Big section heading",
    keywords: "h1 title heading large",
    run: (ed) => ed.chain().focus().toggleHeading({ level: 1 }).run(),
  },
  {
    id: "h2",
    label: "Heading 2",
    hint: "Medium section heading",
    keywords: "h2 subtitle heading",
    run: (ed) => ed.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    id: "h3",
    label: "Heading 3",
    hint: "Compact subheading",
    keywords: "h3 small heading",
    run: (ed) => ed.chain().focus().toggleHeading({ level: 3 }).run(),
  },
  {
    id: "todo",
    label: "Checklist",
    hint: "Interactive [ ] tasks inside note",
    keywords: "todo check checklist task box",
    run: (ed) => ed.chain().focus().toggleTaskList().run(),
  },
  {
    id: "bullet",
    label: "Bullet List",
    hint: "Simple unordered list",
    keywords: "bullet list ul points",
    run: (ed) => ed.chain().focus().toggleBulletList().run(),
  },
  {
    id: "number",
    label: "Numbered List",
    hint: "1, 2, 3 step list",
    keywords: "number ordered list steps",
    run: (ed) => ed.chain().focus().toggleOrderedList().run(),
  },
  {
    id: "callout",
    label: "Callout Note",
    hint: "Highlighted purple stationery box",
    keywords: "callout note box highlight",
    run: (ed) => ed.chain().focus().setCallout({ tone: "note" }).run(),
  },
  {
    id: "tip",
    label: "Tip Box",
    hint: "Green insight callout",
    keywords: "tip callout green idea",
    run: (ed) => ed.chain().focus().setCallout({ tone: "tip" }).run(),
  },
  {
    id: "warn",
    label: "Warning Box",
    hint: "Rose caution callout",
    keywords: "warn warning risk alert callout",
    run: (ed) => ed.chain().focus().setCallout({ tone: "warn" }).run(),
  },
  {
    id: "quote",
    label: "Blockquote",
    hint: "Capture a customer quote",
    keywords: "quote blockquote cite",
    run: (ed) => ed.chain().focus().toggleBlockquote().run(),
  },
  {
    id: "code",
    label: "Code Block",
    hint: "Monospace snippet or payload",
    keywords: "code snippet pre json",
    run: (ed) => ed.chain().focus().toggleCodeBlock().run(),
  },
  {
    id: "table",
    label: "Table 3x3",
    hint: "Clean grid with header row",
    keywords: "table grid matrix rows columns",
    run: (ed) => ed.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    id: "divider",
    label: "Divider Line",
    hint: "Stationery horizontal rule",
    keywords: "divider hr line separator",
    run: (ed) => ed.chain().focus().setHorizontalRule().run(),
  },
  {
    id: "now",
    label: "Timestamp",
    hint: "Insert current date & time",
    keywords: "now time date stamp today",
    run: (ed) => {
      const stamp = new Date().toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
      ed.chain().focus().insertContent(`${stamp} — `).run();
    },
  },
  {
    id: "image",
    label: "Image",
    hint: "Insert photo or screenshot",
    keywords: "image photo picture screenshot",
    run: (_ed, helpers) => helpers.triggerImagePick(),
  },
];

type SlashState = {
  open: boolean;
  query: string;
  rangeFrom: number;
  rangeTo: number;
  top: number;
  left: number;
  selectedIndex: number;
};

const CLOSED_SLASH: SlashState = {
  open: false,
  query: "",
  rangeFrom: 0,
  rangeTo: 0,
  top: 0,
  left: 0,
  selectedIndex: 0,
};

function findMatchesInEditor(editor: Editor, term: string): Array<{ from: number; to: number }> {
  const needle = term.toLowerCase();
  if (!needle) return [];
  const matches: Array<{ from: number; to: number }> = [];
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    const lower = node.text.toLowerCase();
    let idx = lower.indexOf(needle);
    while (idx !== -1) {
      matches.push({ from: pos + idx, to: pos + idx + needle.length });
      idx = lower.indexOf(needle, idx + needle.length);
    }
  });
  return matches;
}

type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

export function WriterPadEditor({
  noteId,
  docVersion,
  initialDoc,
  paperTone,
  paperRuling,
  fontFamily,
  fontSize,
  sheetWidth,
  editable = true,
  embedded = false,
  placeholder,
  onContentChange,
  onSendToTodo,
  onJumpReady,
  externalInsertRef,
  headerSlot,
  footerSlot,
}: WriterPadEditorProps) {
  const placeholderRef = useRef(placeholder ?? "Start writing your thoughts, or type '/' for commands...");
  placeholderRef.current = placeholder ?? "Start writing your thoughts, or type '/' for commands...";
  const [slash, setSlash] = useState<SlashState>(CLOSED_SLASH);
  const [showHighlightMenu, setShowHighlightMenu] = useState(false);
  const [showCalloutMenu, setShowCalloutMenu] = useState(false);
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [showFindBar, setShowFindBar] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [findMatchIdx, setFindMatchIdx] = useState(0);
  const [todoSentNotice, setTodoSentNotice] = useState(false);
  const [listening, setListening] = useState(false);
  const [supportsSpeech, setSupportsSpeech] = useState(false);
  const [uiTick, setUiTick] = useState(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const speechRef = useRef<SpeechRecognitionLike | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const syncedKeyRef = useRef("");
  const onContentChangeRef = useRef(onContentChange);
  onContentChangeRef.current = onContentChange;

  const filteredSlashCommands = useMemo(() => {
    const q = slash.query.trim().toLowerCase();
    if (!q) return SLASH_COMMANDS;
    return SLASH_COMMANDS.filter(
      (cmd) =>
        cmd.id.includes(q) ||
        cmd.label.toLowerCase().includes(q) ||
        cmd.keywords.includes(q),
    );
  }, [slash.query]);

  const slashRef = useRef(slash);
  slashRef.current = slash;
  const filteredCommandsRef = useRef(filteredSlashCommands);
  filteredCommandsRef.current = filteredSlashCommands;

  const triggerImagePick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const executeSlashCommand = useCallback(
    (editorInstance: Editor, cmd: SlashCommandSpec, rangeFrom: number, rangeTo: number) => {
      editorInstance.chain().focus().deleteRange({ from: rangeFrom, to: rangeTo }).run();
      cmd.run(editorInstance, { triggerImagePick });
      setSlash(CLOSED_SLASH);
    },
    [triggerImagePick],
  );

  const handleImageFiles = useCallback(async (editorInstance: Editor, files: File[]) => {
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
      try {
        const dataUrl = await compressImageFileToDataUrl(file);
        editorInstance.chain().focus().setImage({ src: dataUrl, alt: file.name || "image" }).run();
      } catch {
        // Ignore corrupt image
      }
    }
  }, []);

  const editor = useEditor({
    immediatelyRender: false,
    editable,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: {
          openOnClick: false,
          autolink: true,
        },
      }),
      Highlight.configure({ multicolor: true }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({
        table: { resizable: true },
      }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Typography,
      ImageExt.configure({ allowBase64: true }),
      CharacterCount,
      Placeholder.configure({
        placeholder: () => placeholderRef.current,
      }),
      CalloutBlock,
    ],
    content: initialDoc,
    editorProps: {
      attributes: {
        class: "focus:outline-none",
      },
      handleKeyDown: (_view, event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
          event.preventDefault();
          setShowFindBar(true);
          return true;
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
          event.preventDefault();
          setShowLinkInput(true);
          return true;
        }

        const currentSlash = slashRef.current;
        const cmds = filteredCommandsRef.current;
        if (!currentSlash.open || cmds.length === 0) return false;

        if (event.key === "ArrowDown") {
          event.preventDefault();
          setSlash((prev) => ({
            ...prev,
            selectedIndex: (prev.selectedIndex + 1) % cmds.length,
          }));
          return true;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          setSlash((prev) => ({
            ...prev,
            selectedIndex: (prev.selectedIndex - 1 + cmds.length) % cmds.length,
          }));
          return true;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          event.preventDefault();
          const chosen = cmds[currentSlash.selectedIndex] ?? cmds[0];
          const activeEd = editorRef.current;
          if (chosen && activeEd) {
            executeSlashCommand(activeEd, chosen, currentSlash.rangeFrom, currentSlash.rangeTo);
          }
          return true;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          setSlash(CLOSED_SLASH);
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const activeEd = editorRef.current;
        if (!activeEd || !editable) return false;
        const files = Array.from(event.clipboardData?.files ?? []);
        const imageFiles = files.filter((f) => f.type.startsWith("image/"));
        if (imageFiles.length === 0) return false;
        event.preventDefault();
        void handleImageFiles(activeEd, imageFiles);
        return true;
      },
      handleDrop: (_view, event) => {
        const activeEd = editorRef.current;
        if (!activeEd || !editable) return false;
        const files = Array.from(event.dataTransfer?.files ?? []);
        const imageFiles = files.filter((f) => f.type.startsWith("image/"));
        if (imageFiles.length === 0) return false;
        event.preventDefault();
        void handleImageFiles(activeEd, imageFiles);
        return true;
      },
    },
    onCreate: ({ editor: ed }) => {
      editorRef.current = ed;
    },
    onUpdate: ({ editor: ed }) => {
      const json = ed.getJSON() as Record<string, unknown>;
      const text = ed.getText({ blockSeparator: "\n" });
      const words = ed.storage.characterCount?.words?.() ?? 0;
      onContentChangeRef.current(json, text, words);
      setUiTick((t) => t + 1);
    },
    onSelectionUpdate: ({ editor: ed }) => {
      setUiTick((t) => t + 1);
      if (!editable) {
        setSlash(CLOSED_SLASH);
        return;
      }
      const { $from, empty } = ed.state.selection;
      if (!empty || $from.parent.type.name !== "paragraph") {
        setSlash((prev) => (prev.open ? CLOSED_SLASH : prev));
        return;
      }
      const textBefore = $from.parent.textContent.slice(0, $from.parentOffset);
      const match = textBefore.match(/(?:^|\s)\/([a-z0-9]*)$/i);
      if (!match) {
        setSlash((prev) => (prev.open ? CLOSED_SLASH : prev));
        return;
      }
      const query = match[1] ?? "";
      const slashOffset = textBefore.lastIndexOf("/");
      const blockStart = $from.pos - $from.parentOffset;
      const coords = ed.view.coordsAtPos($from.pos);
      setSlash({
        open: true,
        query,
        rangeFrom: blockStart + slashOffset,
        rangeTo: $from.pos,
        top: Math.min(coords.bottom + 6, window.innerHeight - 260),
        left: Math.min(coords.left, window.innerWidth - 270),
        selectedIndex: 0,
      });
    },
  });

  editorRef.current = editor ?? null;

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(editable);
  }, [editor, editable]);

  useEffect(() => {
    if (!editor) return;
    const syncKey = `${noteId}:${docVersion}`;
    if (syncedKeyRef.current === syncKey) return;
    syncedKeyRef.current = syncKey;
    editor.commands.setContent(initialDoc, { emitUpdate: false });
    setSlash(CLOSED_SLASH);
  }, [docVersion, editor, initialDoc, noteId]);

  useEffect(() => {
    if (!editor || !onJumpReady) return;
    onJumpReady((headingIndex: number) => {
      let seen = 0;
      let targetPos: number | null = null;
      editor.state.doc.descendants((node, pos) => {
        if (targetPos !== null) return false;
        if (node.type.name === "heading") {
          if (seen === headingIndex) {
            targetPos = pos + 1;
            return false;
          }
          seen++;
        }
        return true;
      });
      if (targetPos !== null) {
        editor.chain().focus().setTextSelection(targetPos).scrollIntoView().run();
      }
    });
  }, [editor, onJumpReady]);

  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    setSupportsSpeech(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    return () => {
      speechRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!externalInsertRef) return;
    if (!editor) {
      externalInsertRef.current = null;
      return;
    }
    externalInsertRef.current = (markdownSnippet: string) => {
      const parsed = markdownToTipTapDoc(markdownSnippet);
      const nodes = Array.isArray(parsed.content) ? parsed.content : [];
      if (nodes.length > 0) {
        editor.chain().focus().insertContent(nodes).run();
      } else if (markdownSnippet) {
        editor.chain().focus().insertContent(markdownSnippet).run();
      }
    };
    return () => {
      externalInsertRef.current = null;
    };
  }, [editor, externalInsertRef]);

  useEffect(() => {
    if (!showHighlightMenu && !showCalloutMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setShowHighlightMenu(false);
        setShowCalloutMenu(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [showCalloutMenu, showHighlightMenu]);

  const findMatches = useMemo(() => {
    if (!editor || !showFindBar || !findQuery.trim()) return [];
    return findMatchesInEditor(editor, findQuery.trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, findQuery, showFindBar, noteId, docVersion, uiTick]);

  const jumpToMatch = (idx: number) => {
    if (!editor || findMatches.length === 0) return;
    const wrapped = (idx + findMatches.length) % findMatches.length;
    const match = findMatches[wrapped]!;
    setFindMatchIdx(wrapped);
    editor.chain().focus().setTextSelection(match).scrollIntoView().run();
  };

  const handleReplaceCurrent = () => {
    if (!editor || findMatches.length === 0) return;
    const match = findMatches[findMatchIdx % findMatches.length]!;
    editor
      .chain()
      .focus()
      .setTextSelection(match)
      .insertContent(replaceQuery)
      .run();
  };

  const handleReplaceAll = () => {
    if (!editor || !findQuery.trim()) return;
    const matches = findMatchesInEditor(editor, findQuery.trim());
    if (matches.length === 0) return;
    const tr = editor.state.tr;
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i]!;
      tr.insertText(replaceQuery, m.from, m.to);
    }
    editor.view.dispatch(tr);
  };

  const handleApplyLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor) return;
    const clean = linkUrl.trim();
    if (!clean) {
      editor.chain().focus().unsetLink().run();
    } else {
      const href = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
    setShowLinkInput(false);
    setLinkUrl("");
  };

  const toggleVoiceDictation = () => {
    if (!editor || !editable) return;
    if (listening && speechRef.current) {
      speechRef.current.stop();
      setListening(false);
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechCtor) return;

    const rec = new SpeechCtor();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = "en-US";
    rec.onresult = (event) => {
      let spoken = "";
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        if (res?.isFinal && res[0]?.transcript) {
          spoken += `${res[0].transcript.trim()} `;
        }
      }
      if (spoken.trim()) {
        editor.chain().focus().insertContent(`${spoken.trim()} `).run();
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    speechRef.current = rec;
    rec.start();
    setListening(true);
  };

  const handleSendSelectionToTodo = async () => {
    if (!editor || !onSendToTodo) return;
    const { from, to } = editor.state.selection;
    const text = editor.state.doc.textBetween(from, to, " ").trim();
    if (!text) return;
    await onSendToTodo(text.slice(0, 220));
    setTodoSentNotice(true);
    setTimeout(() => setTodoSentNotice(false), 2000);
  };

  const paperToneClass: Record<NotePaperTone, string> = {
    white:
      "border-slate-200/90 bg-white text-slate-900 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-100",
    ivory:
      "border-amber-200/75 bg-[#FBF8F1] text-[#1E1B16] dark:border-amber-900/40 dark:bg-[#171511] dark:text-[#F3EFE6]",
    sage:
      "border-emerald-200/70 bg-[#F3F7F4] text-[#16221B] dark:border-emerald-900/40 dark:bg-[#101713] dark:text-[#E5EFE8]",
    midnight:
      "writer-paper-midnight border-slate-700/70 bg-[#141923] text-slate-100 dark:border-zinc-700/70 dark:bg-[#0D1119] dark:text-zinc-100",
  };

  const rulingClass: Record<NotePaperRuling, string> = {
    plain: "",
    ruled: "writer-paper-ruled",
    dots: "writer-paper-dots",
  };

  const fontClass: Record<NoteFontFamily, string> = {
    sans: "writer-font-sans",
    serif: "writer-font-serif",
    mono: "writer-font-mono",
  };

  const sizeClass: Record<NoteFontSize, string> = {
    sm: "writer-size-sm",
    md: "writer-size-md",
    lg: "writer-size-lg",
  };

  const blockSelectValue = (() => {
    if (!editor) return "p";
    if (editor.isActive("heading", { level: 1 })) return "h1";
    if (editor.isActive("heading", { level: 2 })) return "h2";
    if (editor.isActive("heading", { level: 3 })) return "h3";
    if (editor.isActive("blockquote")) return "quote";
    if (editor.isActive("codeBlock")) return "code";
    return "p";
  })();

  const applyBlockType = (val: string) => {
    if (!editor) return;
    if (val === "p") editor.chain().focus().setParagraph().run();
    else if (val === "h1") editor.chain().focus().toggleHeading({ level: 1 }).run();
    else if (val === "h2") editor.chain().focus().toggleHeading({ level: 2 }).run();
    else if (val === "h3") editor.chain().focus().toggleHeading({ level: 3 }).run();
    else if (val === "quote") editor.chain().focus().toggleBlockquote().run();
    else if (val === "code") editor.chain().focus().toggleCodeBlock().run();
  };

  const activeAlign = editor?.isActive({ textAlign: "center" })
    ? "center"
    : editor?.isActive({ textAlign: "right" })
      ? "right"
      : "left";

  const cycleAlignment = () => {
    if (!editor) return;
    const next = activeAlign === "left" ? "center" : activeAlign === "center" ? "right" : "left";
    editor.chain().focus().setTextAlign(next).run();
  };

  const inTable = Boolean(editor?.isActive("table"));

  const iconBtnClass = (active = false) =>
    `grid ${embedded ? "size-6.5" : "size-7"} shrink-0 cursor-pointer place-items-center rounded-md transition ${
      active
        ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/20 dark:text-indigo-300"
        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
    }`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Slim Stationery Formatting Bar */}
      {editable && editor && (
        <div
          ref={toolbarRef}
          className={`no-print relative z-20 flex shrink-0 flex-wrap items-center border-b border-slate-200/80 bg-white dark:border-zinc-800 dark:bg-[#111114] ${
            embedded ? "gap-0.5 px-2.5 py-1.5" : "gap-1 px-3 py-1.5"
          }`}
        >
          <button
            type="button"
            onClick={() => editor.chain().focus().undo().run()}
            disabled={!editor.can().undo()}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className={`${iconBtnClass()} disabled:opacity-35`}
          >
            <Undo2 size={13.5} />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().redo().run()}
            disabled={!editor.can().redo()}
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
            className={`${iconBtnClass()} disabled:opacity-35`}
          >
            <Redo2 size={13.5} />
          </button>

          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-zinc-800" />

          <select
            aria-label="Text style"
            value={blockSelectValue}
            onChange={(e) => applyBlockType(e.target.value)}
            className="h-7 cursor-pointer rounded-md border border-slate-200 bg-slate-50/80 px-2 text-[11px] font-medium text-slate-700 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
          >
            <option value="p">Paragraph</option>
            <option value="h1">Heading 1</option>
            <option value="h2">Heading 2</option>
            <option value="h3">Heading 3</option>
            <option value="quote">Quote</option>
            <option value="code">Code Block</option>
          </select>

          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-zinc-800" />

          <button
            type="button"
            onClick={() => editor.chain().focus().toggleBold().run()}
            title="Bold (Ctrl+B)"
            aria-label="Bold"
            className={iconBtnClass(editor.isActive("bold"))}
          >
            <Bold size={13.5} />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleItalic().run()}
            title="Italic (Ctrl+I)"
            aria-label="Italic"
            className={iconBtnClass(editor.isActive("italic"))}
          >
            <Italic size={13.5} />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleUnderline().run()}
            title="Underline (Ctrl+U)"
            aria-label="Underline"
            className={iconBtnClass(editor.isActive("underline"))}
          >
            <UnderlineIcon size={13.5} />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleStrike().run()}
            title="Strikethrough"
            aria-label="Strikethrough"
            className={iconBtnClass(editor.isActive("strike"))}
          >
            <Strikethrough size={13.5} />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleCode().run()}
            title="Inline Code"
            aria-label="Inline Code"
            className={iconBtnClass(editor.isActive("code"))}
          >
            <Code size={13.5} />
          </button>

          {/* Highlighter Marker Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowHighlightMenu((v) => !v);
                setShowCalloutMenu(false);
              }}
              title="Highlight Marker"
              aria-label="Highlight Marker"
              className={iconBtnClass(editor.isActive("highlight"))}
            >
              <Highlighter size={13.5} />
            </button>
            {showHighlightMenu && (
              <div className="absolute left-0 top-8 z-50 flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white p-1.5 shadow-xl dark:border-zinc-800 dark:bg-[#17171B]">
                {HIGHLIGHT_SWATCHES.map((sw) => (
                  <button
                    key={sw.color}
                    type="button"
                    title={sw.label}
                    onClick={() => {
                      editor.chain().focus().toggleHighlight({ color: sw.color }).run();
                      setShowHighlightMenu(false);
                    }}
                    className={`size-5 cursor-pointer rounded-full border transition hover:scale-110 ${sw.swatchClass}`}
                  />
                ))}
                <button
                  type="button"
                  title="Remove highlight"
                  onClick={() => {
                    editor.chain().focus().unsetHighlight().run();
                    setShowHighlightMenu(false);
                  }}
                  className="grid size-5 cursor-pointer place-items-center rounded-full border border-slate-200 text-slate-400 hover:text-slate-700 dark:border-zinc-700"
                >
                  <X size={10} />
                </button>
              </div>
            )}
          </div>

          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-zinc-800" />

          <button
            type="button"
            onClick={() => editor.chain().focus().toggleBulletList().run()}
            title="Bullet List"
            aria-label="Bullet List"
            className={iconBtnClass(editor.isActive("bulletList"))}
          >
            <List size={13.5} />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
            title="Numbered List"
            aria-label="Numbered List"
            className={iconBtnClass(editor.isActive("orderedList"))}
          >
            <ListOrdered size={13.5} />
          </button>
          <button
            type="button"
            onClick={() => editor.chain().focus().toggleTaskList().run()}
            title="Checklist"
            aria-label="Checklist"
            className={iconBtnClass(editor.isActive("taskList"))}
          >
            <ListChecks size={13.5} />
          </button>

          <button
            type="button"
            onClick={cycleAlignment}
            title={`Align (${activeAlign})`}
            aria-label="Cycle alignment"
            className={iconBtnClass(activeAlign !== "left")}
          >
            {activeAlign === "center" ? (
              <AlignCenter size={13.5} />
            ) : activeAlign === "right" ? (
              <AlignRight size={13.5} />
            ) : (
              <AlignLeft size={13.5} />
            )}
          </button>

          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-zinc-800" />

          {/* Callout Box Picker */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowCalloutMenu((v) => !v);
                setShowHighlightMenu(false);
              }}
              title="Callout Box"
              aria-label="Callout Box"
              className={iconBtnClass(editor.isActive("calloutBlock"))}
            >
              <Lightbulb size={13.5} />
            </button>
            {showCalloutMenu && (
              <div className="absolute left-0 top-8 z-50 flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-1.5 text-[11px] font-medium shadow-xl dark:border-zinc-800 dark:bg-[#17171B]">
                {(["note", "tip", "idea", "warn"] as CalloutTone[]).map((tone) => (
                  <button
                    key={tone}
                    type="button"
                    onClick={() => {
                      if (editor.isActive("calloutBlock", { tone })) {
                        editor.chain().focus().unsetCallout().run();
                      } else {
                        editor.chain().focus().setCallout({ tone }).run();
                      }
                      setShowCalloutMenu(false);
                    }}
                    className="cursor-pointer rounded-md px-2 py-1 capitalize text-slate-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    {tone}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
            title="Insert 3x3 Table"
            aria-label="Insert Table"
            className={iconBtnClass(inTable)}
          >
            <Table2 size={13.5} />
          </button>

          <button
            type="button"
            onClick={() => {
              const currentHref = String(editor.getAttributes("link").href ?? "");
              setLinkUrl(currentHref);
              setShowLinkInput((v) => !v);
            }}
            title="Insert Link (Ctrl+K)"
            aria-label="Insert Link"
            className={iconBtnClass(editor.isActive("link"))}
          >
            <Link2 size={13.5} />
          </button>

          <button
            type="button"
            onClick={triggerImagePick}
            title="Insert Image (or Ctrl+V paste)"
            aria-label="Insert Image"
            className={iconBtnClass()}
          >
            <ImagePlus size={13.5} />
          </button>

          <button
            type="button"
            onClick={() => editor.chain().focus().setHorizontalRule().run()}
            title="Divider Line"
            aria-label="Divider Line"
            className={iconBtnClass()}
          >
            <Minus size={13.5} />
          </button>

          <button
            type="button"
            onClick={() => {
              const stamp = new Date().toLocaleString("en-US", {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
              });
              editor.chain().focus().insertContent(`${stamp} — `).run();
            }}
            title="Insert Timestamp"
            aria-label="Insert Timestamp"
            className={iconBtnClass()}
          >
            <Clock size={13.5} />
          </button>

          {supportsSpeech && (
            <button
              type="button"
              onClick={toggleVoiceDictation}
              title={listening ? "Stop voice dictation" : "Dictate note with mic"}
              aria-label="Voice dictation"
              className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition ${
                listening
                  ? "bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300"
                  : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
              }`}
            >
              {listening ? <MicOff size={13} /> : <Mic size={13} />}
              {listening && <span className="size-1.5 animate-pulse rounded-full bg-rose-500" />}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowFindBar((v) => !v)}
            title="Find & Replace (Ctrl+F)"
            aria-label="Find and Replace"
            className={iconBtnClass(showFindBar)}
          >
            <Search size={13.5} />
          </button>

          <span
            className={`ml-auto hidden text-[10.5px] text-slate-400 dark:text-zinc-500 ${
              embedded ? "2xl:inline" : "xl:inline"
            }`}
          >
            Type <code className="rounded bg-slate-100 px-1 py-0.5 text-[10px] dark:bg-zinc-800">/</code> for blocks
          </span>
        </div>
      )}

      {/* Contextual Table Bar (only shown while cursor inside table) */}
      {editable && editor && inTable && (
        <div className="no-print flex shrink-0 flex-wrap items-center gap-1.5 border-b border-indigo-200/70 bg-indigo-50/70 px-3 py-1 text-[11px] text-indigo-800 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-200">
          <span className="font-semibold">Table:</span>
          <button type="button" onClick={() => editor.chain().focus().addRowAfter().run()} className="rounded px-1.5 py-0.5 hover:bg-white/80 dark:hover:bg-zinc-800">+ Row</button>
          <button type="button" onClick={() => editor.chain().focus().addColumnAfter().run()} className="rounded px-1.5 py-0.5 hover:bg-white/80 dark:hover:bg-zinc-800">+ Col</button>
          <button type="button" onClick={() => editor.chain().focus().deleteRow().run()} className="rounded px-1.5 py-0.5 hover:bg-white/80 dark:hover:bg-zinc-800">- Row</button>
          <button type="button" onClick={() => editor.chain().focus().deleteColumn().run()} className="rounded px-1.5 py-0.5 hover:bg-white/80 dark:hover:bg-zinc-800">- Col</button>
          <button type="button" onClick={() => editor.chain().focus().deleteTable().run()} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-rose-600 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/20">
            <Trash2 size={10.5} />
            Delete Table
          </button>
        </div>
      )}

      {/* Inline Link Input Popover */}
      {showLinkInput && editable && (
        <form
          onSubmit={handleApplyLink}
          className="no-print flex shrink-0 items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-zinc-800 dark:bg-[#17171B]"
        >
          <Link2 size={13} className="text-slate-400" />
          <input
            type="text"
            autoFocus
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            placeholder="Paste URL (leave blank to remove link)..."
            className="h-7 flex-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
          />
          <button
            type="submit"
            className="h-7 rounded-md bg-slate-900 px-2.5 text-[11px] font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950"
          >
            Apply
          </button>
          <button
            type="button"
            onClick={() => setShowLinkInput(false)}
            className="grid size-7 place-items-center text-slate-400 hover:text-slate-700"
          >
            <X size={13} />
          </button>
        </form>
      )}

      {/* Compact Find & Replace Strip */}
      {showFindBar && (
        <div className="no-print flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-200 bg-slate-50/90 px-3 py-1.5 text-xs dark:border-zinc-800 dark:bg-[#17171B]">
          <Search size={12} className="text-slate-400" />
          <input
            type="text"
            autoFocus
            value={findQuery}
            onChange={(e) => {
              setFindQuery(e.target.value);
              setFindMatchIdx(0);
            }}
            placeholder="Find in note..."
            className="h-7 w-40 rounded-md border border-slate-200 bg-white px-2 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
          />
          <span className="min-w-[44px] text-[10.5px] text-slate-500 dark:text-zinc-400">
            {findQuery.trim()
              ? findMatches.length > 0
                ? `${(findMatchIdx % findMatches.length) + 1}/${findMatches.length}`
                : "0/0"
              : ""}
          </span>
          <button
            type="button"
            disabled={findMatches.length === 0}
            onClick={() => jumpToMatch(findMatchIdx - 1)}
            aria-label="Previous match"
            className="grid size-6.5 place-items-center rounded border border-slate-200 bg-white disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900"
          >
            <ChevronUp size={12} />
          </button>
          <button
            type="button"
            disabled={findMatches.length === 0}
            onClick={() => jumpToMatch(findMatchIdx + 1)}
            aria-label="Next match"
            className="grid size-6.5 place-items-center rounded border border-slate-200 bg-white disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900"
          >
            <ChevronDown size={12} />
          </button>

          {editable && (
            <>
              <Replace size={12} className="ml-1 text-slate-400" />
              <input
                type="text"
                value={replaceQuery}
                onChange={(e) => setReplaceQuery(e.target.value)}
                placeholder="Replace..."
                className="h-7 w-36 rounded-md border border-slate-200 bg-white px-2 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
              <button
                type="button"
                disabled={findMatches.length === 0}
                onClick={handleReplaceCurrent}
                className="h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900"
              >
                Replace
              </button>
              <button
                type="button"
                disabled={findMatches.length === 0}
                onClick={handleReplaceAll}
                className="h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900"
              >
                All
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setShowFindBar(false)}
            aria-label="Close find"
            className="ml-auto grid size-6.5 place-items-center text-slate-400 hover:text-slate-700"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Hidden File Picker for Images */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (editor && files.length > 0) {
            void handleImageFiles(editor, files);
          }
          e.target.value = "";
        }}
      />

      {/* Tactile Paper Sheet Area */}
      <div className={`min-h-0 flex-1 overflow-y-auto ${embedded ? "px-2.5 py-2.5 sm:px-4 sm:py-3.5" : "px-3 py-4 sm:px-6 sm:py-6"}`}>
        <div
          className={`writer-print-sheet mx-auto flex min-h-full flex-col rounded-2xl border transition-colors ${
            embedded
              ? "px-5 py-5 shadow-[0_6px_24px_rgba(15,23,42,0.055)] sm:px-8 sm:py-6"
              : "px-6 py-6 shadow-[0_8px_30px_rgba(15,23,42,0.06)] sm:px-12 sm:py-9"
          } ${paperToneClass[paperTone]} ${rulingClass[paperRuling]} ${fontClass[fontFamily]}`}
          style={{
            maxWidth: sheetWidth === "wide" ? "1020px" : "780px",
          }}
        >
          {headerSlot}

          <div
            onClick={(e) => {
              if (editable && editor && e.target === e.currentTarget) {
                editor.commands.focus("end");
              }
            }}
            className={`writer-pad-editor mt-4 flex-1 cursor-text ${sizeClass[fontSize]}`}
          >
            {editor && (
              <BubbleMenu
                editor={editor}
                shouldShow={({ editor: ed, from, to }) =>
                  editable && from !== to && !ed.isActive("image")
                }
              >
                <div className="no-print flex items-center gap-0.5 rounded-xl border border-slate-200/90 bg-white/95 p-1 text-slate-700 shadow-lg backdrop-blur-md dark:border-zinc-700 dark:bg-[#18181D]/95 dark:text-zinc-200">
                  <button
                    type="button"
                    onClick={() => editor.chain().focus().toggleBold().run()}
                    className={iconBtnClass(editor.isActive("bold"))}
                    aria-label="Bold selection"
                  >
                    <Bold size={12.5} />
                  </button>
                  <button
                    type="button"
                    onClick={() => editor.chain().focus().toggleItalic().run()}
                    className={iconBtnClass(editor.isActive("italic"))}
                    aria-label="Italic selection"
                  >
                    <Italic size={12.5} />
                  </button>
                  <button
                    type="button"
                    onClick={() => editor.chain().focus().toggleUnderline().run()}
                    className={iconBtnClass(editor.isActive("underline"))}
                    aria-label="Underline selection"
                  >
                    <UnderlineIcon size={12.5} />
                  </button>
                  <button
                    type="button"
                    onClick={() => editor.chain().focus().toggleStrike().run()}
                    className={iconBtnClass(editor.isActive("strike"))}
                    aria-label="Strike selection"
                  >
                    <Strikethrough size={12.5} />
                  </button>
                  <button
                    type="button"
                    onClick={() => editor.chain().focus().toggleHighlight({ color: "#fef08a" }).run()}
                    className={iconBtnClass(editor.isActive("highlight"))}
                    aria-label="Highlight selection"
                  >
                    <Highlighter size={12.5} />
                  </button>
                  <button
                    type="button"
                    onClick={() => editor.chain().focus().toggleCode().run()}
                    className={iconBtnClass(editor.isActive("code"))}
                    aria-label="Code selection"
                  >
                    <Code size={12.5} />
                  </button>
                  {onSendToTodo && (
                    <>
                      <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-zinc-700" />
                      <button
                        type="button"
                        onClick={() => void handleSendSelectionToTodo()}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-semibold text-[#4F46E5] hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-500/20"
                      >
                        {todoSentNotice ? <Check size={12} /> : <CheckSquare size={12} />}
                        {todoSentNotice ? "Added!" : "+ To-Do"}
                      </button>
                    </>
                  )}
                </div>
              </BubbleMenu>
            )}

            <EditorContent editor={editor} />
          </div>

          {footerSlot}
        </div>
      </div>

      {/* '/' Slash Command Floating Palette */}
      {slash.open && editor && filteredSlashCommands.length > 0 && (
        <div
          style={{ top: slash.top, left: slash.left }}
          className="no-print fixed z-50 w-64 overflow-hidden rounded-xl border border-slate-200/95 bg-white/95 p-1.5 shadow-2xl backdrop-blur-md dark:border-zinc-800 dark:bg-[#141418]/95"
        >
          <div className="mb-1 flex items-center justify-between px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
            <span className="inline-flex items-center gap-1">
              <Sparkles size={10} /> Insert Block
            </span>
            <span>Enter ↵</span>
          </div>
          <div className="max-h-60 space-y-0.5 overflow-y-auto">
            {filteredSlashCommands.map((cmd, idx) => {
              const selected = idx === slash.selectedIndex;
              return (
                <button
                  key={cmd.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    executeSlashCommand(editor, cmd, slash.rangeFrom, slash.rangeTo);
                  }}
                  className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left transition ${
                    selected
                      ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/20 dark:text-indigo-300"
                      : "text-slate-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  }`}
                >
                  <div>
                    <p className="text-xs font-medium">{cmd.label}</p>
                    <p className="text-[10.5px] opacity-70">{cmd.hint}</p>
                  </div>
                  <span className="rounded bg-black/5 px-1.5 py-0.5 text-[10px] font-mono opacity-65 dark:bg-white/10">
                    /{cmd.id}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
