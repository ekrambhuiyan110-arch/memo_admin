import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Link2,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  AI_PROMPT_SECTIONS,
  type AiPromptCustomInputs,
  type AiPromptMode,
  type AiPromptSectionId,
  buildAiPromptText,
} from '../../data/aiPrompts';
import {
  fetchAiPromptWorkspace,
  saveAiChatLinks,
  saveCustomAiPrompts,
} from '../../services/memorizerService';
import type {
  AiChatLinkItem,
  CustomAiPromptCategory,
  CustomAiPromptItem,
} from '../../types/memorizer';
import { formatDateTime, isSafeHttpUrl } from '../../utils/firestore';
import { ConfirmDialog } from '../ConfirmDialog';

interface AiPromptStudioProps {
  sectionIds: AiPromptSectionId[];
  defaultSectionId?: AiPromptSectionId;
  title?: string;
  subtitle?: string;
}

const EMPTY_INPUTS: AiPromptCustomInputs = {
  topic: '',
  courseName: '',
  courseId: '',
  count: '',
  runningDate: '',
};

const CUSTOM_CATEGORY_OPTIONS: { value: CustomAiPromptCategory; label: string }[] = [
  { value: 'general', label: 'সাধারণ (General)' },
  { value: 'course', label: 'Course' },
  { value: 'qb', label: 'Question Bank' },
  { value: 'exam_single', label: 'Exam (Single-Sheet)' },
  { value: 'exam_multi', label: 'Exam (Multi-Sheet)' },
  { value: 'book', label: 'Books / Summaries' },
];

const CUSTOM_CATEGORY_LABEL: Record<CustomAiPromptCategory, string> = {
  general: 'General',
  course: 'Course',
  qb: 'Question Bank',
  exam_single: 'Exam (Single)',
  exam_multi: 'Exam (Multi)',
  book: 'Books / Summaries',
};

const CUSTOM_CATEGORY_BADGE_CLS: Record<CustomAiPromptCategory, string> = {
  general: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  course: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  qb: 'bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300',
  exam_single: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  exam_multi: 'bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300',
  book: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
};

const AI_PROVIDER_OPTIONS = [
  'ChatGPT',
  'Gemini',
  'Claude',
  'Perplexity',
  'DeepSeek',
  'Grok',
  'অন্যান্য',
] as const;

const PROVIDER_BADGE_CLS: Record<string, string> = {
  ChatGPT: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950',
  Gemini: 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950',
  Claude: 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-950',
  Perplexity: 'border-cyan-200 bg-cyan-50 text-cyan-800 hover:bg-cyan-100 dark:border-cyan-800/70 dark:bg-cyan-950/50 dark:text-cyan-300 dark:hover:bg-cyan-950',
  DeepSeek: 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950',
  Grok: 'border-zinc-300 bg-zinc-100 text-zinc-800 hover:bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700',
};

function getProviderBadgeClass(provider: string): string {
  return (
    PROVIDER_BADGE_CLS[provider] ??
    'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
  );
}

// Lightweight module cache so switching template tabs feels instant while Firestore syncs
let cachedCustomPrompts: CustomAiPromptItem[] | null = null;
let cachedAiChatLinks: AiChatLinkItem[] | null = null;

export function AiPromptStudio({
  sectionIds,
  defaultSectionId,
  title = 'AI Prompt Studio',
  subtitle = 'যেকোনো AI মডেলে (ChatGPT, Gemini, Claude) কপি-পেস্ট করে এক্স্যাক্ট শিট ও কলাম অনুযায়ী ফাইল বানান।',
}: AiPromptStudioProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const availableSections = useMemo(
    () => AI_PROMPT_SECTIONS.filter((sec) => sectionIds.includes(sec.id)),
    [sectionIds]
  );
  const isMultiSection = availableSections.length > 1;

  const [selectedId, setSelectedId] = useState<AiPromptSectionId>(
    defaultSectionId && sectionIds.includes(defaultSectionId)
      ? defaultSectionId
      : availableSections[0]?.id ?? 'course'
  );
  const [inputs, setInputs] = useState<AiPromptCustomInputs>(EMPTY_INPUTS);
  const [copiedMode, setCopiedMode] = useState<string | null>(null);

  // Saved Custom Prompts state (Firestore: appConfig/customAiPrompts)
  const [customPrompts, setCustomPrompts] = useState<CustomAiPromptItem[]>(
    () => cachedCustomPrompts ?? []
  );
  const [loadingCustom, setLoadingCustom] = useState<boolean>(cachedCustomPrompts === null);
  const [customLoadError, setCustomLoadError] = useState<string | null>(null);
  const [savingCustom, setSavingCustom] = useState(false);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPromptId, setEditingPromptId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftCategory, setDraftCategory] = useState<CustomAiPromptCategory>(
    isMultiSection ? 'general' : selectedId
  );
  const [draftNote, setDraftNote] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [draftChatUrl, setDraftChatUrl] = useState('');
  const [draftChatLabel, setDraftChatLabel] = useState('');

  // Saved AI Chatbot Links state (Firestore: appConfig/customAiPrompts.chatLinks)
  const [chatLinks, setChatLinks] = useState<AiChatLinkItem[]>(
    () => cachedAiChatLinks ?? []
  );
  const [chatEditorOpen, setChatEditorOpen] = useState(false);
  const [manageChats, setManageChats] = useState(false);
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [chatDraftLabel, setChatDraftLabel] = useState('');
  const [chatDraftProvider, setChatDraftProvider] = useState<string>('ChatGPT');
  const [chatDraftUrl, setChatDraftUrl] = useState('');
  const [chatDraftNote, setChatDraftNote] = useState('');
  const [savingChat, setSavingChat] = useState(false);
  const [deletingChat, setDeletingChat] = useState<AiChatLinkItem | null>(null);

  const [customSearch, setCustomSearch] = useState('');
  const [customFilterCategory, setCustomFilterCategory] = useState<
    'all' | 'section_plus_general' | CustomAiPromptCategory
  >(isMultiSection ? 'all' : 'section_plus_general');
  const [deletingPrompt, setDeletingPrompt] = useState<CustomAiPromptItem | null>(null);

  const customSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!sectionIds.includes(selectedId)) {
      setSelectedId(
        defaultSectionId && sectionIds.includes(defaultSectionId)
          ? defaultSectionId
          : availableSections[0]?.id ?? 'course'
      );
    }
  }, [sectionIds, defaultSectionId, availableSections, selectedId]);

  const activeSection =
    availableSections.find((s) => s.id === selectedId) ?? availableSections[0];

  const withResourcePrompt = useMemo(
    () => buildAiPromptText(activeSection.id, 'with_resource', inputs),
    [activeSection.id, inputs]
  );

  const fromScratchPrompt = useMemo(
    () => buildAiPromptText(activeSection.id, 'from_scratch', inputs),
    [activeSection.id, inputs]
  );

  const hasCustomValues = Boolean(
    inputs.topic ||
      inputs.courseName ||
      inputs.courseId ||
      inputs.count ||
      inputs.runningDate
  );

  const copyTextWithFallback = async (text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch {
        // Fall through to execCommand fallback
      }
    }
    if (typeof document !== 'undefined') {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      textarea.style.pointerEvents = 'none';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      if (ok) return;
    }
    throw new Error('Clipboard unavailable');
  };

  const loadCustomPrompts = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoadingCustom(true);
    setCustomLoadError(null);
    try {
      const workspace = await fetchAiPromptWorkspace();
      cachedCustomPrompts = workspace.prompts;
      cachedAiChatLinks = workspace.chatLinks;
      setCustomPrompts(workspace.prompts);
      setChatLinks(workspace.chatLinks);
    } catch (err) {
      setCustomLoadError(
        err instanceof Error ? err.message : 'কাস্টম প্রম্পট লোড করা যায়নি।'
      );
    } finally {
      setLoadingCustom(false);
    }
  }, []);

  useEffect(() => {
    void loadCustomPrompts(cachedCustomPrompts === null || cachedAiChatLinks === null);
  }, [loadCustomPrompts]);

  useEffect(() => {
    if (!isMultiSection) {
      setCustomFilterCategory('section_plus_general');
    }
  }, [isMultiSection, selectedId]);

  const scrollToCustomSection = () => {
    window.setTimeout(() => {
      customSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const openNewChatEditor = () => {
    setEditingChatId(null);
    setChatDraftLabel('');
    setChatDraftProvider('ChatGPT');
    setChatDraftUrl('');
    setChatDraftNote('');
    setChatEditorOpen(true);
  };

  const openEditChatEditor = (link: AiChatLinkItem) => {
    setEditingChatId(link.id);
    setChatDraftLabel(link.label);
    setChatDraftProvider(link.provider || 'ChatGPT');
    setChatDraftUrl(link.url);
    setChatDraftNote(link.note ?? '');
    setChatEditorOpen(true);
  };

  const closeChatEditor = () => {
    setChatEditorOpen(false);
    setEditingChatId(null);
    setChatDraftLabel('');
    setChatDraftUrl('');
    setChatDraftNote('');
  };

  const handleSaveChatLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const labelTrimmed = chatDraftLabel.trim();
    const urlTrimmed = chatDraftUrl.trim();
    if (!labelTrimmed || !urlTrimmed) {
      showToast('নাম ও AI চ্যাট লিংক আবশ্যক', 'error');
      return;
    }
    if (!isSafeHttpUrl(urlTrimmed)) {
      showToast('সঠিক লিংক দিন', 'error', 'লিংক অবশ্যই https:// অথবা http:// দিয়ে শুরু হতে হবে।');
      return;
    }
    if (!user?.email) {
      showToast('সেভ করতে সাইন ইন করুন', 'error');
      return;
    }

    const now = Date.now();
    const isEditing = Boolean(editingChatId);
    const nextLink: AiChatLinkItem = {
      id: editingChatId ?? `chat_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      label: labelTrimmed,
      provider: chatDraftProvider.trim() || 'AI',
      url: urlTrimmed,
      note: chatDraftNote.trim() || undefined,
      updatedBy: user.email,
      updatedAt: now,
    };

    const nextList = isEditing
      ? chatLinks.map((c) => (c.id === editingChatId ? nextLink : c))
      : [nextLink, ...chatLinks];

    setSavingChat(true);
    try {
      const saved = await saveAiChatLinks(nextList, user.email);
      cachedAiChatLinks = saved;
      setChatLinks(saved);
      closeChatEditor();
      showToast(
        isEditing ? 'AI চ্যাট লিংক আপডেট হয়েছে' : 'AI চ্যাট লিংক সেভ হয়েছে',
        'success',
        labelTrimmed
      );
    } catch (err) {
      showToast(
        'চ্যাট লিংক সেভ করা যায়নি',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setSavingChat(false);
    }
  };

  const handleConfirmDeleteChat = async () => {
    if (!deletingChat || !user?.email) return;
    const target = deletingChat;
    const nextList = chatLinks.filter((c) => c.id !== target.id);
    setSavingChat(true);
    try {
      const saved = await saveAiChatLinks(nextList, user.email);
      cachedAiChatLinks = saved;
      setChatLinks(saved);
      if (editingChatId === target.id) {
        closeChatEditor();
      }
      setDeletingChat(null);
      showToast('AI চ্যাট লিংক ডিলিট হয়েছে', 'success', target.label);
    } catch (err) {
      showToast(
        'ডিলিট করা যায়নি',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setSavingChat(false);
    }
  };

  const openNewCustomEditor = (prefill?: {
    title?: string;
    category?: CustomAiPromptCategory;
    note?: string;
    content?: string;
    chatUrl?: string;
    chatLabel?: string;
  }) => {
    setEditingPromptId(null);
    setDraftTitle(prefill?.title ?? '');
    setDraftCategory(prefill?.category ?? (isMultiSection ? 'general' : activeSection.id));
    setDraftNote(prefill?.note ?? '');
    setDraftContent(prefill?.content ?? '');
    setDraftChatUrl(prefill?.chatUrl ?? '');
    setDraftChatLabel(prefill?.chatLabel ?? '');
    setEditorOpen(true);
    scrollToCustomSection();
  };

  const openEditCustomEditor = (item: CustomAiPromptItem) => {
    setEditingPromptId(item.id);
    setDraftTitle(item.title);
    setDraftCategory(item.category);
    setDraftNote(item.note ?? '');
    setDraftContent(item.content);
    setDraftChatUrl(item.chatUrl ?? '');
    setDraftChatLabel(item.chatLabel ?? '');
    setEditorOpen(true);
    scrollToCustomSection();
  };

  const closeEditor = () => {
    setEditorOpen(false);
    setEditingPromptId(null);
    setDraftTitle('');
    setDraftNote('');
    setDraftContent('');
    setDraftChatUrl('');
    setDraftChatLabel('');
  };

  const handleSaveCustomPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    const titleTrimmed = draftTitle.trim();
    const contentTrimmed = draftContent.trim();
    const chatUrlTrimmed = draftChatUrl.trim();
    if (!titleTrimmed || !contentTrimmed) {
      showToast('শিরোনাম ও প্রম্পট টেক্সট আবশ্যক', 'error');
      return;
    }
    if (chatUrlTrimmed && !isSafeHttpUrl(chatUrlTrimmed)) {
      showToast('সঠিক AI চ্যাট লিংক দিন', 'error', 'লিংক অবশ্যই https:// অথবা http:// দিয়ে শুরু হতে হবে।');
      return;
    }
    if (!user?.email) {
      showToast('সেভ করতে সাইন ইন করুন', 'error');
      return;
    }

    const now = Date.now();
    const isEditing = Boolean(editingPromptId);
    const nextItem: CustomAiPromptItem = {
      id: editingPromptId ?? `prompt_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      title: titleTrimmed,
      category: draftCategory,
      note: draftNote.trim() || undefined,
      content: draftContent,
      chatUrl: chatUrlTrimmed || undefined,
      chatLabel: chatUrlTrimmed ? draftChatLabel.trim() || undefined : undefined,
      updatedBy: user.email,
      updatedAt: now,
    };

    const nextList = isEditing
      ? customPrompts.map((p) => (p.id === editingPromptId ? nextItem : p))
      : [nextItem, ...customPrompts];

    setSavingCustom(true);
    try {
      const saved = await saveCustomAiPrompts(nextList, user.email);
      cachedCustomPrompts = saved;
      setCustomPrompts(saved);
      closeEditor();
      showToast(
        isEditing ? 'কাস্টম প্রম্পট আপডেট হয়েছে' : 'নতুন কাস্টম প্রম্পট সেভ হয়েছে',
        'success',
        titleTrimmed
      );
    } catch (err) {
      showToast(
        'কাস্টম প্রম্পট সেভ করা যায়নি',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setSavingCustom(false);
    }
  };

  const handleConfirmDeletePrompt = async () => {
    if (!deletingPrompt || !user?.email) return;
    const target = deletingPrompt;
    const nextList = customPrompts.filter((p) => p.id !== target.id);
    setSavingCustom(true);
    try {
      const saved = await saveCustomAiPrompts(nextList, user.email);
      cachedCustomPrompts = saved;
      setCustomPrompts(saved);
      if (editingPromptId === target.id) {
        closeEditor();
      }
      setDeletingPrompt(null);
      showToast('কাস্টম প্রম্পট ডিলিট হয়েছে', 'success', target.title);
    } catch (err) {
      showToast(
        'ডিলিট করা যায়নি',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setSavingCustom(false);
    }
  };

  const handleCopyCustomPrompt = async (item: CustomAiPromptItem) => {
    const key = `custom:${item.id}`;
    try {
      await copyTextWithFallback(item.content);
      setCopiedMode(key);
      showToast('কাস্টম প্রম্পট কপি হয়েছে', 'success', item.title);
      window.setTimeout(() => {
        setCopiedMode((prev) => (prev === key ? null : prev));
      }, 2200);
    } catch {
      showToast('ক্লিপবোর্ডে কপি করা যায়নি', 'error');
    }
  };

  const filteredCustomPrompts = useMemo(() => {
    const q = customSearch.trim().toLowerCase();
    return customPrompts.filter((item) => {
      if (customFilterCategory === 'section_plus_general') {
        if (item.category !== activeSection.id && item.category !== 'general') {
          return false;
        }
      } else if (customFilterCategory !== 'all') {
        if (item.category !== customFilterCategory) return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.note ?? '').toLowerCase().includes(q) ||
        item.content.toLowerCase().includes(q)
      );
    });
  }, [customPrompts, customSearch, customFilterCategory, activeSection.id]);

  const handleCopyPrompt = async (mode: AiPromptMode, text: string) => {
    const key = `${activeSection.id}:${mode}`;
    try {
      await copyTextWithFallback(text);
      setCopiedMode(key);
      showToast(
        'AI প্রম্পট কপি হয়েছে',
        'success',
        mode === 'with_resource'
          ? 'এবার AI চ্যাটে প্রম্পটটি পেস্ট করে আপনার রিসোর্স/ফাইল দিন।'
          : 'এবার যেকোনো AI চ্যাটে সরাসরি পেস্ট করে রান করুন।'
      );
      window.setTimeout(() => {
        setCopiedMode((prev) => (prev === key ? null : prev));
      }, 2200);
    } catch {
      showToast('ক্লিপবোর্ডে কপি করা যায়নি', 'error');
    }
  };

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200/85 bg-white dark:border-slate-800 dark:bg-[#11141B]">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
            <Terminal className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {title}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {subtitle}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {availableSections.length > 1 && (
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900">
              {availableSections.map((sec) => {
                const active = sec.id === activeSection.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => setSelectedId(sec.id)}
                    className={`h-7 rounded-md px-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {sec.shortLabel}
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={() => openNewChatEditor()}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950"
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>চ্যাট লিংক</span>
          </button>

          <button
            type="button"
            onClick={() => openNewCustomEditor()}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>কাস্টম প্রম্পট</span>
          </button>
        </div>
      </div>

      {/* Saved AI Chatbot Quick-Launch Links Bar */}
      <div className="border-b border-slate-200/80 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-[#11141B]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              <MessageSquare className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>AI চ্যাট শর্টকাট:</span>
            </span>

            {chatLinks.length === 0 ? (
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                এখনো কোনো AI চ্যাটের লিংক সেভ করা হয়নি—এক ক্লিকে আগের চ্যাটে যেতে লিংক যোগ করুন।
              </span>
            ) : (
              chatLinks.map((link) => (
                <div key={link.id} className="inline-flex items-center gap-0.5">
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={link.note ? `${link.provider}: ${link.label} — ${link.note}` : `${link.provider}: ${link.label}`}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium whitespace-nowrap transition-colors ${getProviderBadgeClass(
                      link.provider
                    )}`}
                  >
                    <span className="opacity-75">{link.provider}</span>
                    <span aria-hidden="true" className="opacity-40">
                      ·
                    </span>
                    <span className="max-w-[160px] truncate">{link.label}</span>
                    <ExternalLink className="h-3 w-3 shrink-0 opacity-75" />
                  </a>
                  {manageChats && (
                    <div className="inline-flex items-center gap-0.5 pl-0.5">
                      <button
                        type="button"
                        onClick={() => openEditChatEditor(link)}
                        data-tip="এডিট"
                        aria-label={`Edit ${link.label}`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-zinc-900 dark:text-slate-300"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingChat(link)}
                        data-tip="ডিলিট"
                        aria-label={`Delete ${link.label}`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:bg-zinc-900 dark:text-slate-500"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {chatLinks.length > 0 && (
              <button
                type="button"
                onClick={() => setManageChats((prev) => !prev)}
                className={`h-7 rounded-md px-2 text-[11px] font-medium transition-colors ${
                  manageChats
                    ? 'bg-slate-200 text-slate-900 dark:bg-slate-700 dark:text-slate-100'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {manageChats ? 'শেষ' : 'ম্যানেজ'}
              </button>
            )}
            <button
              type="button"
              onClick={openNewChatEditor}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 transition-colors hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 dark:border-slate-700 dark:bg-zinc-900 dark:text-slate-200 dark:hover:border-emerald-700 dark:hover:bg-emerald-950/50 dark:hover:text-emerald-300"
            >
              <Plus className="h-3 w-3" />
              <span>লিংক যোগ</span>
            </button>
          </div>
        </div>

        {/* Inline Add/Edit AI Chatbot Link Form */}
        {chatEditorOpen && (
          <form
            onSubmit={handleSaveChatLink}
            className="mt-2.5 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 dark:border-emerald-900/60 dark:bg-emerald-950/20"
          >
            <div className="flex items-center justify-between gap-2 pb-2">
              <span className="text-xs font-semibold text-emerald-950 dark:text-emerald-200">
                {editingChatId ? 'AI চ্যাট লিংক এডিট করুন' : 'নতুন AI চ্যাট লিংক সেভ করুন'}
              </span>
              <button
                type="button"
                onClick={closeChatEditor}
                aria-label="Close chat link editor"
                className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
              <label className="block sm:col-span-3">
                <span className="block text-[10px] font-medium text-slate-600 dark:text-slate-300">
                  AI মডেল
                </span>
                <select
                  value={chatDraftProvider}
                  onChange={(e) => setChatDraftProvider(e.target.value)}
                  className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
                >
                  {AI_PROVIDER_OPTIONS.map((prov) => (
                    <option key={prov} value={prov}>
                      {prov}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block sm:col-span-4">
                <span className="block text-[10px] font-medium text-slate-600 dark:text-slate-300">
                  চ্যাটের নাম *
                </span>
                <input
                  type="text"
                  required
                  value={chatDraftLabel}
                  onChange={(e) => setChatDraftLabel(e.target.value)}
                  placeholder="যেমন: BCS প্রশ্ন তৈরি চ্যাট"
                  className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
                />
              </label>

              <label className="block sm:col-span-5">
                <span className="block text-[10px] font-medium text-slate-600 dark:text-slate-300">
                  চ্যাটবট লিংক (URL) *
                </span>
                <input
                  type="url"
                  required
                  value={chatDraftUrl}
                  onChange={(e) => setChatDraftUrl(e.target.value)}
                  placeholder="https://chatgpt.com/c/... বা https://gemini.google.com/app/..."
                  className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
                />
              </label>
            </div>

            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <input
                type="text"
                value={chatDraftNote}
                onChange={(e) => setChatDraftNote(e.target.value)}
                placeholder="সংক্ষিপ্ত নোট (ঐচ্ছিক)"
                className="h-8 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
              />
              <div className="flex shrink-0 items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={closeChatEditor}
                  disabled={savingChat}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-zinc-900 dark:text-slate-200"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={savingChat}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingChat ? 'সেভ হচ্ছে...' : 'লিংক সেভ'}</span>
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* Sheet Rule & Columns Summary (Unboxed clean metadata) */}
      <div className="border-b border-slate-200/80 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/40">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            Sheet নিয়ম:
          </span>
          <span className="font-medium text-indigo-700 dark:text-indigo-300">
            {activeSection.sheetRuleTitle}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
            ·
          </span>
          <span className="text-slate-500 dark:text-slate-400">
            {activeSection.fileFormats}
          </span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          {activeSection.sheetRuleDetail}
        </p>
        <div className="mt-2 overflow-x-auto rounded-md border border-slate-200/80 bg-white px-3 py-1.5 text-[11px] text-slate-700 dark:border-slate-800 dark:bg-zinc-950 dark:text-slate-300">
          <span className="mr-2 font-semibold text-slate-500 dark:text-slate-400">
            কলাম:
          </span>
          {activeSection.columns.join('  |  ')}
        </div>
      </div>

      {/* Optional Quick-Fill Customizers */}
      <div className="border-b border-slate-200/80 px-4 py-3 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
            <span>ঐচ্ছিক কাস্টমাইজেশন </span>
            <span className="font-normal text-slate-500 dark:text-slate-400">
              (ফাঁকা রাখলে প্রম্পটে ডিফল্ট গাইড প্লেসহোল্ডার থাকবে)
            </span>
          </p>
          {hasCustomValues && (
            <button
              type="button"
              onClick={() => setInputs(EMPTY_INPUTS)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <RotateCcw className="h-3 w-3" />
              <span>রিসেট</span>
            </button>
          )}
        </div>

        <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block">
            <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              বিষয় / টপিক
            </span>
            <input
              type="text"
              value={inputs.topic}
              onChange={(e) => setInputs((prev) => ({ ...prev, topic: e.target.value }))}
              placeholder={activeSection.topicHint}
              className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
            />
          </label>

          <label className="block">
            <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
              পরিমাণ / সংখ্যা
            </span>
            <input
              type="text"
              value={inputs.count}
              onChange={(e) => setInputs((prev) => ({ ...prev, count: e.target.value }))}
              placeholder={activeSection.defaultCountHint}
              className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
            />
          </label>

          {activeSection.showCourseInputs && (
            <>
              <label className="block">
                <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Course Name
                </span>
                <input
                  type="text"
                  value={inputs.courseName}
                  onChange={(e) =>
                    setInputs((prev) => ({ ...prev, courseName: e.target.value }))
                  }
                  placeholder="যেমন: BCS 47 Preliminary"
                  className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  CourseID &amp; RunningDate
                </span>
                <div className="mt-1 grid grid-cols-2 gap-1.5">
                  <input
                    type="text"
                    value={inputs.courseId}
                    onChange={(e) =>
                      setInputs((prev) => ({ ...prev, courseId: e.target.value }))
                    }
                    placeholder="bcs_47_preli"
                    className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
                  />
                  <input
                    type="date"
                    value={inputs.runningDate}
                    onChange={(e) =>
                      setInputs((prev) => ({ ...prev, runningDate: e.target.value }))
                    }
                    className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
                  />
                </div>
              </label>
            </>
          )}
        </div>
      </div>

      {/* Dual Prompts Grid: With Resource vs From Scratch */}
      <div className="grid grid-cols-1 divide-y divide-slate-200/80 lg:grid-cols-2 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
        {/* Prompt 1: With Resource */}
        <div className="flex flex-col p-4">
          <div className="flex items-start justify-between gap-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  ১. রিসোর্স / ডেটা / ফাইল শেয়ার করা থাকলে
                </h4>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                PDF, নোট, ছবি, ডকুমেন্ট বা টেক্সট দিয়ে ফাইল বানাতে এই প্রম্পট কপি করুন।
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  openNewCustomEditor({
                    title: `${activeSection.shortLabel} (কাস্টম — রিসোর্সসহ)`,
                    category: activeSection.id,
                    note: 'বিল্ট-ইন টেমপ্লেট থেকে তৈরি',
                    content: withResourcePrompt,
                  })
                }
                data-tip="কাস্টম হিসেবে এডিট ও সেভ"
                aria-label="Clone as custom prompt"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 dark:border-slate-700 dark:bg-zinc-900 dark:text-slate-300 dark:hover:border-indigo-700 dark:hover:bg-indigo-950/50 dark:hover:text-indigo-300"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleCopyPrompt('with_resource', withResourcePrompt)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-xs font-medium text-white whitespace-nowrap transition-colors hover:bg-indigo-700"
              >
                {copiedMode === `${activeSection.id}:with_resource` ? (
                  <span key="copied" className="inline-flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5 shrink-0" />
                    <span>কপি হয়েছে</span>
                  </span>
                ) : (
                  <span key="idle" className="inline-flex items-center gap-1.5">
                    <Copy className="h-3.5 w-3.5 shrink-0" />
                    <span>প্রম্পট কপি</span>
                  </span>
                )}
              </button>
            </div>
          </div>

          <pre className="mt-3 max-h-[340px] flex-1 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200/80 bg-slate-50/80 p-3 font-sans text-[12px] leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-zinc-950 dark:text-slate-200">
            {withResourcePrompt}
          </pre>
        </div>

        {/* Prompt 2: From Scratch (No Resource) */}
        <div className="flex flex-col p-4">
          <div className="flex items-start justify-between gap-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Terminal className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  ২. কিছু শেয়ার না করলে (AI নিজে তৈরি করবে)
                </h4>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                কোনো ফাইল ছাড়াই শুধু টপিক/সিলেবাস অনুযায়ী AI নিজে কনটেন্ট তৈরি করবে।
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  openNewCustomEditor({
                    title: `${activeSection.shortLabel} (কাস্টম — সরাসরি)`,
                    category: activeSection.id,
                    note: 'বিল্ট-ইন টেমপ্লেট থেকে তৈরি',
                    content: fromScratchPrompt,
                  })
                }
                data-tip="কাস্টম হিসেবে এডিট ও সেভ"
                aria-label="Clone as custom prompt"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 dark:border-slate-700 dark:bg-zinc-900 dark:text-slate-300 dark:hover:border-emerald-700 dark:hover:bg-emerald-950/50 dark:hover:text-emerald-300"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleCopyPrompt('from_scratch', fromScratchPrompt)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 whitespace-nowrap transition-colors hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 dark:border-slate-700 dark:bg-zinc-900 dark:text-slate-100 dark:hover:border-emerald-700 dark:hover:bg-emerald-950/50 dark:hover:text-emerald-300"
              >
                {copiedMode === `${activeSection.id}:from_scratch` ? (
                  <span key="copied" className="inline-flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>কপি হয়েছে</span>
                  </span>
                ) : (
                  <span key="idle" className="inline-flex items-center gap-1.5">
                    <Copy className="h-3.5 w-3.5 shrink-0" />
                    <span>প্রম্পট কপি</span>
                  </span>
                )}
              </button>
            </div>
          </div>

          <pre className="mt-3 max-h-[340px] flex-1 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200/80 bg-slate-50/80 p-3 font-sans text-[12px] leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-zinc-950 dark:text-slate-200">
            {fromScratchPrompt}
          </pre>
        </div>
      </div>

      {/* Custom Saved Prompts Library */}
      <div
        ref={customSectionRef}
        className="border-t border-slate-200/85 bg-slate-50/45 p-4 dark:border-slate-800 dark:bg-slate-900/25"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <BookmarkPlus className="h-3.5 w-3.5" />
            </span>
            <div>
              <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                আমার কাস্টম প্রম্পট ({customPrompts.length})
              </h4>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                নিজের মতো প্রম্পট লিখে সেভ করুন—পরে যেকোনো ডিভাইস থেকে কপি, এডিট বা ডিলিট করতে পারবেন।
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadCustomPrompts(true)}
              disabled={loadingCustom}
              data-tip="রিফ্রেশ করুন"
              aria-label="Refresh custom prompts"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-zinc-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingCustom ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => openNewCustomEditor()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white shadow-xs transition-colors hover:bg-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>নতুন প্রম্পট লিখুন</span>
            </button>
          </div>
        </div>

        {/* Inline Editor Form */}
        {editorOpen && (
          <form
            onSubmit={handleSaveCustomPrompt}
            className="mt-3.5 rounded-xl border border-blue-200 bg-white p-4 shadow-xs dark:border-blue-900/60 dark:bg-[#11141B]"
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
              <h5 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                {editingPromptId ? 'কাস্টম প্রম্পট এডিট করুন' : 'নতুন কাস্টম প্রম্পট লিখুন'}
              </h5>
              <button
                type="button"
                onClick={closeEditor}
                aria-label="Close prompt editor"
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="block md:col-span-2">
                <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  শিরোনাম *
                </span>
                <input
                  type="text"
                  required
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder="যেমন: BCS বাংলা সাহিত্য শর্ট নোট প্রম্পট"
                  className="mt-1 h-8.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  ক্যাটাগরি
                </span>
                <select
                  value={draftCategory}
                  onChange={(e) => setDraftCategory(e.target.value as CustomAiPromptCategory)}
                  className="mt-1 h-8.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
                >
                  {CUSTOM_CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="mt-3 block">
              <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                সংক্ষিপ্ত নোট (ঐচ্ছিক)
              </span>
              <input
                type="text"
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                placeholder="যেমন: PDF আপলোডের পর ChatGPT/Gemini-তে ব্যবহারের জন্য"
                className="mt-1 h-8.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
              />
            </label>

            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="block md:col-span-2">
                <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  AI চ্যাট লিংক (ঐচ্ছিক — এক ক্লিকে আগের চ্যাটে যাওয়ার জন্য)
                </span>
                <input
                  type="url"
                  value={draftChatUrl}
                  onChange={(e) => setDraftChatUrl(e.target.value)}
                  placeholder="https://chatgpt.com/c/... বা https://gemini.google.com/app/..."
                  className="mt-1 h-8.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  চ্যাট বাটনের নাম (ঐচ্ছিক)
                </span>
                <input
                  type="text"
                  value={draftChatLabel}
                  onChange={(e) => setDraftChatLabel(e.target.value)}
                  placeholder="যেমন: Gemini চ্যাট খুলুন"
                  className="mt-1 h-8.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
                />
              </label>
            </div>

            {chatLinks.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] text-slate-500 dark:text-slate-400">
                  সেভ করা লিংক থেকে বসান:
                </span>
                {chatLinks.slice(0, 6).map((link) => (
                  <button
                    key={link.id}
                    type="button"
                    onClick={() => {
                      setDraftChatUrl(link.url);
                      setDraftChatLabel(`${link.provider} · ${link.label}`);
                    }}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  >
                    {link.provider} · {link.label}
                  </button>
                ))}
              </div>
            )}

            <label className="mt-3 block">
              <div className="flex items-center justify-between gap-2">
                <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  প্রম্পট টেক্সট *
                </span>
                <span className="text-[10px] tabular-nums text-slate-400 dark:text-slate-500">
                  {draftContent.length} অক্ষর
                </span>
              </div>
              <textarea
                required
                rows={8}
                value={draftContent}
                onChange={(e) => setDraftContent(e.target.value)}
                placeholder="এখানে আপনার নিজের AI প্রম্পট লিখুন..."
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-3 font-sans text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
              />
            </label>

            <div className="mt-3.5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeEditor}
                disabled={savingCustom}
                className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-zinc-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={savingCustom}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-medium text-white shadow-xs transition-colors hover:bg-blue-700 disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                <span>
                  {savingCustom
                    ? 'সেভ হচ্ছে...'
                    : editingPromptId
                      ? 'আপডেট সেভ করুন'
                      : 'সেভ করুন'}
                </span>
              </button>
            </div>
          </form>
        )}

        {/* Load Error Banner */}
        {customLoadError && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200">
            <span>{customLoadError}</span>
            <button
              type="button"
              onClick={() => void loadCustomPrompts(true)}
              className="shrink-0 rounded border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-zinc-900 dark:text-amber-200"
            >
              আবার চেষ্টা করুন
            </button>
          </div>
        )}

        {/* Search & Filter Bar */}
        {customPrompts.length > 0 && (
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={customSearch}
                onChange={(e) => setCustomSearch(e.target.value)}
                placeholder="কাস্টম প্রম্পট খুঁজুন..."
                className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-100"
              />
            </div>

            {isMultiSection ? (
              <select
                value={customFilterCategory}
                onChange={(e) =>
                  setCustomFilterCategory(
                    e.target.value as 'all' | 'section_plus_general' | CustomAiPromptCategory
                  )
                }
                aria-label="Filter custom prompts by category"
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-zinc-950 dark:text-slate-200"
              >
                <option value="all">সব ক্যাটাগরি ({customPrompts.length})</option>
                {CUSTOM_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            ) : (
              <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setCustomFilterCategory('section_plus_general')}
                  className={`h-7 rounded-md px-2.5 text-[11px] font-medium transition-colors ${
                    customFilterCategory === 'section_plus_general'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {activeSection.shortLabel} ও General
                </button>
                <button
                  type="button"
                  onClick={() => setCustomFilterCategory('all')}
                  className={`h-7 rounded-md px-2.5 text-[11px] font-medium transition-colors ${
                    customFilterCategory === 'all'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  সব ({customPrompts.length})
                </button>
              </div>
            )}
          </div>
        )}

        {/* Saved Prompts List */}
        {loadingCustom ? (
          <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-zinc-900" />
            <div className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-zinc-900" />
          </div>
        ) : filteredCustomPrompts.length === 0 ? (
          <div className="mt-3 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white/70 px-4 py-7 text-center dark:border-slate-700 dark:bg-zinc-950/40">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              {customPrompts.length === 0
                ? 'এখনো কোনো কাস্টম প্রম্পট সেভ করা হয়নি।'
                : 'এই ফিল্টারে কোনো কাস্টম প্রম্পট পাওয়া যায়নি।'}
            </p>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              {customPrompts.length === 0
                ? 'উপরের "নতুন প্রম্পট লিখুন" বাটনে ক্লিক করে লিখুন অথবা বিল্ট-ইন প্রম্পটের বুকমার্ক আইকনে ক্লিক করে কাস্টমাইজ করুন।'
                : 'সার্চ বা ফিল্টার পরিবর্তন করে আবার দেখুন।'}
            </p>
            {customPrompts.length === 0 && !editorOpen && (
              <button
                type="button"
                onClick={() => openNewCustomEditor()}
                className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>প্রথম কাস্টম প্রম্পট লিখুন</span>
              </button>
            )}
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
            {filteredCustomPrompts.map((item) => {
              const isCopied = copiedMode === `custom:${item.id}`;
              return (
                <article
                  key={item.id}
                  className="flex flex-col rounded-xl border border-slate-200/85 bg-white p-3.5 dark:border-slate-800 dark:bg-[#11141B]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h5 className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {item.title}
                        </h5>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap ${CUSTOM_CATEGORY_BADGE_CLS[item.category]}`}
                        >
                          {CUSTOM_CATEGORY_LABEL[item.category]}
                        </span>
                      </div>
                      {item.note && (
                        <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {item.note}
                        </p>
                      )}
                      <p className="mt-0.5 text-[10px] tabular-nums text-slate-400 dark:text-slate-500">
                        আপডেট: {formatDateTime(item.updatedAt)}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {item.chatUrl && isSafeHttpUrl(item.chatUrl) && (
                        <a
                          href={item.chatUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-tip={item.chatLabel ? `${item.chatLabel} খুলুন` : 'আগের AI চ্যাট খুলুন'}
                          aria-label={`Open AI chat for ${item.title}`}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950"
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span className="hidden sm:inline">চ্যাট</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleCopyCustomPrompt(item)}
                        data-tip={isCopied ? 'কপি হয়েছে' : 'প্রম্পট কপি'}
                        aria-label={`Copy ${item.title}`}
                        className="inline-flex h-7 items-center gap-1 rounded-md bg-blue-600 px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-blue-700"
                      >
                        {isCopied ? (
                          <Check className="h-3 w-3" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{isCopied ? 'কপিড' : 'কপি'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditCustomEditor(item)}
                        data-tip="এডিট"
                        aria-label={`Edit ${item.title}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-zinc-900 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingPrompt(item)}
                        data-tip="ডিলিট"
                        aria-label={`Delete ${item.title}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:bg-zinc-900 dark:text-slate-500 dark:hover:border-red-900/60 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  <pre className="mt-2.5 max-h-48 flex-1 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200/80 bg-slate-50/80 p-2.5 font-sans text-[11px] leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-zinc-950 dark:text-slate-200">
                    {item.content}
                  </pre>
                </article>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deletingPrompt)}
        title="কাস্টম প্রম্পট ডিলিট করবেন?"
        description={`"${deletingPrompt?.title ?? ''}" প্রম্পটটি স্থায়ীভাবে মুছে ফেলা হবে।`}
        confirmLabel="ডিলিট করুন"
        loading={savingCustom}
        onConfirm={() => void handleConfirmDeletePrompt()}
        onCancel={() => setDeletingPrompt(null)}
      />

      <ConfirmDialog
        open={Boolean(deletingChat)}
        title="AI চ্যাট লিংক ডিলিট করবেন?"
        description={`"${deletingChat?.label ?? ''}" শর্টকাট লিংকটি মুছে ফেলা হবে।`}
        confirmLabel="ডিলিট করুন"
        loading={savingChat}
        onConfirm={() => void handleConfirmDeleteChat()}
        onCancel={() => setDeletingChat(null)}
      />
    </section>
  );
}
