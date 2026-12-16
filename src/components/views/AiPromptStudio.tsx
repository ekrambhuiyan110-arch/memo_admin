import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, FileText, RotateCcw, Terminal } from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import {
  AI_PROMPT_SECTIONS,
  type AiPromptCustomInputs,
  type AiPromptMode,
  type AiPromptSectionId,
  buildAiPromptText,
} from '../../data/aiPrompts';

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

export function AiPromptStudio({
  sectionIds,
  defaultSectionId,
  title = 'AI Prompt Studio',
  subtitle = 'যেকোনো AI মডেলে (ChatGPT, Gemini, Claude) কপি-পেস্ট করে এক্স্যাক্ট শিট ও কলাম অনুযায়ী ফাইল বানান।',
}: AiPromptStudioProps) {
  const { showToast } = useToast();
  const availableSections = useMemo(
    () => AI_PROMPT_SECTIONS.filter((sec) => sectionIds.includes(sec.id)),
    [sectionIds]
  );

  const [selectedId, setSelectedId] = useState<AiPromptSectionId>(
    defaultSectionId && sectionIds.includes(defaultSectionId)
      ? defaultSectionId
      : availableSections[0]?.id ?? 'course'
  );
  const [inputs, setInputs] = useState<AiPromptCustomInputs>(EMPTY_INPUTS);
  const [copiedMode, setCopiedMode] = useState<string | null>(null);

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

          <pre className="mt-3 max-h-[340px] flex-1 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200/80 bg-slate-50/80 p-3 font-sans text-[12px] leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-zinc-950 dark:text-slate-200">
            {fromScratchPrompt}
          </pre>
        </div>
      </div>
    </section>
  );
}
