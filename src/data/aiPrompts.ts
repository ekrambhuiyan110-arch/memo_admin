export type AiPromptSectionId =
  | 'course'
  | 'qb'
  | 'exam_single'
  | 'exam_multi'
  | 'book'
  | 'poster';

export type AiPromptMode = 'with_resource' | 'from_scratch';

export interface AiPromptCustomInputs {
  topic: string;
  courseName: string;
  courseId: string;
  count: string;
  runningDate: string;
}

export interface AiPromptSectionSpec {
  id: AiPromptSectionId;
  label: string;
  shortLabel: string;
  sheetRuleTitle: string;
  sheetRuleDetail: string;
  fileFormats: string;
  columns: string[];
  showCourseInputs?: boolean;
  showDateInput?: boolean;
  defaultCountHint: string;
  topicHint: string;
}

export const AI_PROMPT_SECTIONS: AiPromptSectionSpec[] = [
  {
    id: 'course',
    label: 'Course (Flashcards / Study Items)',
    shortLabel: 'Course',
    sheetRuleTitle: 'Single-Sheet (.xlsx বা .csv — ১টি মাত্র শিট)',
    sheetRuleDetail:
      'একটি ফাইল = একটি Course। একাধিক শিট তৈরি করবেন না; শুধু ১টি শিট থাকবে (শিটের নাম কোর্স/টপিক অনুসারে দিন, যেমন Vocabulary বা Sheet1)।',
    fileFormats: '.xlsx / .csv',
    columns: [
      'Id',
      'place1:Word',
      'place2:Meaning',
      'place3:Synonyms',
      'place4:Example',
      'place5:Mnemonic',
      'group1:Topic',
      'group2:Level',
    ],
    defaultCountHint: '৩০টি আইটেম',
    topicHint: 'যেমন: GRE High Frequency Vocabulary বা বাংলা সমার্থক শব্দ',
  },
  {
    id: 'qb',
    label: 'Question Bank (QB)',
    shortLabel: 'Question Bank',
    sheetRuleTitle: 'Multi-Sheet (.xlsx — একাধিক শিট) অথবা Single-Sheet (.csv)',
    sheetRuleDetail:
      'Excel (.xlsx) হলে বিষয়/অধ্যায় অনুযায়ী একাধিক শিট তৈরি করা যাবে—প্রতিটি শিটের নাম অ্যাপে আলাদা Sub-Bank (bankName) হিসেবে দেখাবে (যেমন English, Bangla, Analytical)। CSV হলে ১টি শিট হবে।',
    fileFormats: '.xlsx (Multi-Sheet) / .csv (Single-Sheet)',
    columns: [
      'Id',
      'Question',
      'Opt1',
      'Opt2',
      'Opt3',
      'Opt4',
      'Opt5',
      'Ans',
      'Explanation',
      'Stem',
      'filter1:Subject',
      'filter2:Year',
    ],
    defaultCountHint: '৫০টি MCQ প্রশ্ন',
    topicHint: 'যেমন: BCS Preliminary English & Analytical Ability',
  },
  {
    id: 'exam_single',
    label: 'Exam Workbook · Single-Sheet',
    shortLabel: 'Exam (Single-Sheet)',
    sheetRuleTitle: 'Single-Sheet (.csv বা .xlsx — শুধুমাত্র ১টি শিট)',
    sheetRuleDetail:
      'শুধু ১টি শিট থাকবে (আলাদা Courses বা প্রশ্নের শিট থাকবে না)। একই Serial নম্বরের সব রো মিলে ১টি Exam তৈরি হবে। Status কলাম থাকবে না—RunningDate থেকেই অটো Status নির্ধারিত হবে।',
    fileFormats: '.csv / .xlsx (1 Sheet)',
    columns: [
      'CourseID',
      'Course',
      'Serial',
      'ExamTitle',
      'Subject',
      'RunningDate',
      'Duration',
      'Syllabus',
      'Question',
      'Opt1',
      'Opt2',
      'Opt3',
      'Opt4',
      'Answer',
      'Explanation',
      'Stem',
      'Marks',
      'NegMarks',
    ],
    showCourseInputs: true,
    showDateInput: true,
    defaultCountHint: '২টি এক্সাম (প্রতিটিতে ২০টি প্রশ্ন)',
    topicHint: 'যেমন: BCS 47 Model Test (English & Bangla)',
  },
  {
    id: 'exam_multi',
    label: 'Exam Workbook · Multi-Sheet',
    shortLabel: 'Exam (Multi-Sheet)',
    sheetRuleTitle: 'Multi-Sheet (.xlsx — একাধিক শিট: Exams + প্রতিটি পরীক্ষার আলাদা শিট)',
    sheetRuleDetail:
      'Sheet 1-এর নাম হবে "Exams" (শুধু পরীক্ষার রুটিন, আলাদা Courses শিট লাগবে না)। Sheet 2, 3... হবে প্রতিটি পরীক্ষার আলাদা প্রশ্নের শিট, যার ট্যাব নাম Sheet 1-এর "SheetName" কলামের সাথে হুবহু মিলবে।',
    fileFormats: '.xlsx (Multi-Sheet)',
    columns: [
      'Sheet 1 (Exams): ExamID, CourseID, ExamTitle, Subject, RunningDate, Duration, MarksPerQuestion, NegativeMark, SheetName, Syllabus, instruction',
      'Sheet 2+ (<SheetName>): Id, Question, Opt1, Opt2, Opt3, Opt4, Opt5, Ans, Explanation, Stem, Subject',
    ],
    showCourseInputs: true,
    showDateInput: true,
    defaultCountHint: '২টি এক্সাম (প্রতিটিতে ২৫টি প্রশ্ন)',
    topicHint: 'যেমন: BCS Preliminary English / Bank Combined Model Test',
  },
  {
    id: 'book',
    label: 'E-Book (HTML / Markdown)',
    shortLabel: 'E-Book',
    sheetRuleTitle: 'Excel / Sheet নয় — সরাসরি UTF-8 Unicode HTML বা Markdown ফাইল',
    sheetRuleDetail:
      'ইবুকের জন্য কোনো Excel ফাইল বা কলাম লাগে না। # Heading 1 দিয়ে Chapter এবং ## Heading 2 দিয়ে Sub-topic সাজিয়ে পরিষ্কার .html বা .md ডকুমেন্ট তৈরি করতে হবে।',
    fileFormats: '.html / .md (UTF-8 Unicode)',
    columns: [
      'Heading 1 (# Chapter Title)',
      'Heading 2 (## Sub-topic)',
      'Structured Paragraphs & Bullet Notes',
      'UTF-8 Unicode Bangla',
    ],
    defaultCountHint: '৪টি অধ্যায়সহ বিস্তারিত নোট',
    topicHint: 'যেমন: বাংলা সাহিত্যের প্রাচীন ও মধ্যযুগ বা English Grammar Master Guide',
  },
  {
    id: 'poster',
    label: 'Editorial / Study Posters (.xlsx / .csv / .docx)',
    shortLabel: 'Posters',
    sheetRuleTitle: 'Multi-Sheet বা Single-Sheet (.xlsx / .csv) — এক সারি = এক পোস্টার',
    sheetRuleDetail:
      'প্রতিটি শিটের নাম অ্যাপে collection হিসেবে ব্যবহৃত হবে (যেমন: আন্তর্জাতিক, বাংলাদেশ, অর্থনীতি)। প্রতিটি সারির Id বাধ্যতামূলক ও অনন্য—কখনো খালি বা ডুপ্লিকেট রাখা যাবে না।',
    fileFormats: '.xlsx / .csv / .docx (UTF-8 Unicode)',
    columns: [
      'Id',
      'Title',
      'Source',
      'Group',
      'MainIdea',
      'Fact1',
      'Fact2',
      'Fact3',
      'Fact4',
      'Keywords',
      'Sec1_Head',
      'Sec1_Text',
      'Sec2_Head',
      'Sec2_Text',
      'Sec3_Head..Sec8_Text',
      'Table',
      'ExamPoints',
      'Opinion',
    ],
    defaultCountHint: '৫টি পোস্টার',
    topicHint: 'যেমন: সাম্প্রতিক আন্তর্জাতিক সম্পর্ক, বাজেট ২০২৬ বা বিমসটেক সম্মেলন',
  },
];

function valueOrPlaceholder(value: string, placeholder: string): string {
  const trimmed = value.trim();
  return trimmed ? trimmed : placeholder;
}

export function buildAiPromptText(
  sectionId: AiPromptSectionId,
  mode: AiPromptMode,
  inputs: AiPromptCustomInputs
): string {
  const topic = valueOrPlaceholder(
    inputs.topic,
    '[এখানে আপনার বিষয় / টপিক লিখুন — যেমন: BCS Preliminary English / বাংলা ব্যাকরণ]'
  );
  const courseName = valueOrPlaceholder(
    inputs.courseName,
    '[কোর্সের নাম লিখুন — যেমন: BCS 47 Preliminary]'
  );
  const courseId = valueOrPlaceholder(
    inputs.courseId,
    '[CourseID লিখুন — যেমন: bcs_47_preliminary]'
  );
  const count = valueOrPlaceholder(
    inputs.count,
    sectionId === 'course'
      ? '[সংখ্যা লিখুন — যেমন: ৫০টি আইটেম]'
      : sectionId === 'qb'
        ? '[সংখ্যা লিখুন — যেমন: প্রতিটি শিটে ৩০টি করে প্রশ্ন]'
        : sectionId === 'book'
          ? '[সংখ্যা লিখুন — যেমন: ৫টি অধ্যায়]'
          : sectionId === 'poster'
            ? '[সংখ্যা লিখুন — যেমন: ৫টি পোস্টার]'
            : '[সংখ্যা লিখুন — যেমন: ২টি এক্সাম, প্রতি এক্সামে ২৫টি প্রশ্ন]'
  );
  const runningDate = valueOrPlaceholder(
    inputs.runningDate,
    'YYYY-MM-DD (যেমন: 2026-12-20)'
  );

  const unicodeAndExportRule = `
গুরুত্বপূর্ণ কারিগরি নিয়ম:
- সব বাংলা লেখা অবশ্যই UTF-8 Unicode ফরম্যাটে (Avro/Noto Sans Bengali স্ট্যান্ডার্ড) লিখবে—কখনোই Bijoy বা ANSI ফন্ট এনকোডিং ব্যবহার করবে না।
- তোমার চ্যাটে ফাইল এক্সপোর্ট সুবিধা থাকলে সরাসরি ডাউনলোডযোগ্য Excel (.xlsx) / CSV ফাইল তৈরি করে দাও; আর সরাসরি ফাইল তৈরি করা না গেলে একই স্ট্রাকচারে কপিযোগ্য CSV কোড-ব্লক এবং প্রিভিউ টেবিল আকারে দাও।`;

  if (sectionId === 'course') {
    const schemaBlock = `Excel / CSV শিট ও কলাম স্ট্রাকচার (অবশ্যই হুবহু অনুসরণ করবে):
1. শিটের সংখ্যা: শুধুমাত্র ১টি শিট (Single-Sheet)। একাধিক শিট তৈরি করবে না। ১টি ফাইল = ১টি Course। শিটের নাম বিষয়ের নাম অনুযায়ী দাও (যেমন: "Vocabulary" বা "Sheet1")।
2. কলামের নাম (Row 1-এ হুবহু এই হেডারগুলো থাকতে হবে):
   - Id (বাধ্যতামূলক: 1, 2, 3... প্রতিটি রো-তে ইউনিক ক্রমিক নম্বর; ফাঁকা বা ডুপ্লিকেট Id রাখা যাবে না)
   - place1:<লেবেল> থেকে সর্বোচ্চ place6:<লেবেল> (বাধ্যতামূলক: অন্তত place1 ও place2 থাকবে। ফ্ল্যাশকার্ডের বিষয় অনুযায়ী লেবেল দাও, যেমন Vocabulary হলে: place1:Word, place2:Meaning, place3:Synonyms, place4:Example, place5:Mnemonic; আর সাধারণ বিষয় হলে: place1:Term, place2:Definition, place3:KeyPoints, place4:Explanation)
   - group1:<নাম>, group2:<নাম> (ঐচ্ছিক: ক্যাটাগরি বা গ্রুপিংয়ের জন্য, যেমন group1:Topic, group2:Level; কোনো গ্রুপিং না থাকলে কলামটি বাদ দিতে পারো অথবা ফাঁকা রাখো)
   - CourseId (ঐচ্ছিক: কাস্টম কোর্স আইডি চাইলে)
   - Status (ঐচ্ছিক: সব অ্যাক্টিভ রো-তে "Active" লিখো)
3. ডেটা মানের নিয়ম:
   - প্রতিটি রো-এর place1, place2 যেন পরিষ্কার, সংক্ষিপ্ত ও নির্ভুল হয় (অ্যাপে ফ্ল্যাশকার্ড আকারে দেখানো হবে)।
   - কোনো হেডার রো-এর আগে খালি বা টাইটেল রো রাখবে না—১ নম্বর রো-ই হবে কলাম হেডার।`;

    if (mode === 'with_resource') {
      return `আমি নিচে / সংযুক্ত ফাইলে আমার স্টাডি রিসোর্স (PDF, নোট, টেক্সট, ডকুমেন্ট বা টেবিল) শেয়ার করছি।
প্রদত্ত রিসোর্স ভালোভাবে বিশ্লেষণ করে গুরুত্বপূর্ণ কোনো তথ্য বাদ না দিয়ে আমাদের Memorizer অ্যাপের Course ফরম্যাটে একটি নিখুঁত Excel (.xlsx বা .csv) ডেটাসেট তৈরি করে দাও।

বিষয় / টপিক নির্দেশনা: ${topic}
প্রত্যাশিত আইটেম সংখ্যা: ${count}

রিসোর্স ব্যবহারের নির্দেশনা:
- সম্পূর্ণ কনটেন্ট প্রদত্ত রিসোর্স থেকেই সংগ্রহ ও সাজাবে; নিজের থেকে অপ্রাসঙ্গিক বা ভুল তথ্য বানাবে না।
- রিসোর্সের তথ্যগুলোকে ফ্ল্যাশকার্ড উপযোগী ছোট ছোট অংশে ভাগ করে place1, place2, place3... কলামে সাজাও এবং প্রাসঙ্গিক Topic/Chapter অনুযায়ী group1 কলামে ভাগ করো।

${schemaBlock}
${unicodeAndExportRule}

[এখানে আপনার রিসোর্স টেক্সট পেস্ট করুন অথবা PDF/ফাইল/ছবি সংযুক্ত করুন]`;
    }

    return `তুমি একজন অভিজ্ঞ কারিকুলাম ও কনটেন্ট ডিজাইনার। কোনো বাহ্যিক ফাইল ছাড়াই তোমার নিজের জ্ঞান ব্যবহার করে নিচের বিষয়ের ওপর পরীক্ষামুখী ও উচ্চমানের ফ্ল্যাশকার্ড Course ডেটা তৈরি করে আমাদের Memorizer অ্যাপের ফরম্যাটে সাজিয়ে দাও।

বিষয় / টপিক: ${topic}
তৈরিকৃত আইটেম সংখ্যা: ${count}

কনটেন্ট মানদণ্ড:
- প্রতিটি এন্ট্রি যেন তথ্যনির্ভুল, সহজবোধ্য এবং পরীক্ষায় কাজে আসার মতো হয়।
- প্রয়োজন অনুযায়ী place3 (Synonyms/Key Facts), place4 (Example/Usage), place5 (Mnemonic/Memory Trick) যোগ করো যাতে শিক্ষার্থীরা সহজে মনে রাখতে পারে।
- যুক্তিসঙ্গত Topic ও Difficulty Level অনুযায়ী group1 ও group2 কলামে সাজাও।

${schemaBlock}
${unicodeAndExportRule}`;
  }

  if (sectionId === 'qb') {
    const schemaBlock = `Excel / CSV শিট ও কলাম স্ট্রাকচার (অবশ্যই হুবহু অনুসরণ করবে):
1. শিটের সংখ্যা:
   - .xlsx ফাইল হলে এক বা একাধিক শিট (Multi-Sheet) তৈরি করতে পারবে—প্রতিটি শিটের ট্যাব নাম অ্যাপে আলাদা Sub-Bank (bankName) হিসেবে দেখাবে (যেমন: "English", "Bangla", "Analytical", "GK")।
   - .csv ফাইল হলে শুধুমাত্র ১টি শিট (Single-Sheet) হবে।
2. কলামের নাম (প্রতিটি শিটের Row 1-এ হুবহু এই কলামগুলো থাকবে):
   - Id (বাধ্যতামূলক: প্রতিটি শিটের ভেতর 1, 2, 3... ইউনিক নম্বর; ফাঁকা বা ডুপ্লিকেট হবে না)
   - Question (বাধ্যতামূলক: মূল MCQ প্রশ্ন)
   - Opt1, Opt2, Opt3, Opt4 (বাধ্যতামূলক: ৪টি উত্তর অপশন)
   - Opt5 (ঐচ্ছিক: ৫ অপশনের প্রশ্ন হলে পূরণ করবে, আর ৪ অপশনের MCQ হলে Opt5 সেল ফাঁকা রাখবে)
   - Ans (বাধ্যতামূলক: পার্সার অনুযায়ী অবশ্যই শুধু "A", "B", "C", "D", "E" অথবা "1", "2", "3", "4", "5" ফরম্যাটে লিখতে হবে—কখনোই পুরো উত্তরের লেখা Ans কলামে লিখবে না)
   - Explanation (বাধ্যতামূলক/সুপারিশকৃত: কেন উত্তরটি সঠিক এবং অন্য অপশনগুলো কেন নয় তার স্পষ্ট ব্যাখ্যা)
   - Stem (ঐচ্ছিক: কম্প্রিহেনশন প্যাসেজ বা পাজল/উদ্দীপকের জন্য Two-Pass নিয়ম—প্রথম প্রশ্নে লিখবে "Passage1: <সম্পূর্ণ উদ্দীপক/প্যাসেজ>" এবং ওই একই প্যাসেজের পরবর্তী প্রশ্নগুলোতে শুধু লিখবে "Passage1"; সাধারণ প্রশ্নে ফাঁকা রাখবে)
   - filter1:Subject, filter2:Year (ঐচ্ছিক: সর্বাধিক filter1 থেকে filter3 পর্যন্ত ফিল্টার কলাম রাখা যাবে, যেমন বিষয়, অধ্যায় বা পরীক্ষার সাল)
   - Status (ঐচ্ছিক: "Active" লিখো)`;

    if (mode === 'with_resource') {
      return `আমি নিচে / সংযুক্ত ফাইলে আমার প্রশ্নপত্র বা স্টাডি রিসোর্স (PDF, ডকুমেন্ট, ছবি বা টেক্সট) শেয়ার করছি।
প্রদত্ত রিসোর্স থেকে প্রশ্ন, অপশন ও সঠিক উত্তর হুবহু যাচাই করে আমাদের Memorizer অ্যাপের Question Bank (QB) ফরম্যাটে একটি নিখুঁত Excel (.xlsx বা .csv) ফাইল তৈরি করে দাও।

বিষয় / টপিক ও শিট বিভাজন: ${topic}
টার্গেট প্রশ্ন সংখ্যা: ${count}

রিসোর্স ব্যবহারের নির্দেশনা:
- রিসোর্সে থাকা সব প্রশ্ন ও অপশন নির্ভুলভাবে তুলে আনবে; কোনো প্রশ্ন মিস করবে না।
- রিসোর্সে উত্তর বা ব্যাখ্যা না থাকলে সঠিক উত্তর যাচাই করে Ans (A-E বা 1-5) এবং সংক্ষিপ্ত নির্ভুল Explanation তৈরি করে দাও।
- রিসোর্সে একাধিক সাবজেক্ট থাকলে প্রতিটির জন্য আলাদা শিট ট্যাব বানাও (যেমন English, Bangla), অথবা এক শিটে রাখলে filter1:Subject দিয়ে আলাদা করো।
- প্যাসেজ/উদ্দীপক ভিত্তিক প্রশ্ন থাকলে Stem কলামে "Passage1: ..." এবং পরের প্রশ্নগুলোতে "Passage1" ব্যবহার করো।

${schemaBlock}
${unicodeAndExportRule}

[এখানে আপনার প্রশ্নপত্র / রিসোর্স টেক্সট পেস্ট করুন অথবা PDF/ফাইল/ছবি সংযুক্ত করুন]`;
    }

    return `তুমি একজন অভিজ্ঞ প্রশ্নপ্রণেতা ও বিষয়-বিশেষজ্ঞ। কোনো বাহ্যিক ফাইল ছাড়াই তোমার নিজের জ্ঞান ব্যবহার করে নিচের টপিকের ওপর মানসম্মত MCQ Question Bank তৈরি করে আমাদের Memorizer অ্যাপের ফরম্যাটে সাজিয়ে দাও।

বিষয় / টপিক ও শিট বিভাজন: ${topic}
প্রশ্নের সংখ্যা: ${count}

প্রশ্ন প্রণয়নের মানদণ্ড:
- সহজ, মাঝারি ও কঠিন—সব ধরনের প্রশ্নের ভারসাম্য রাখবে এবং বিভ্রান্তিকর/ভুল অপশন তৈরি করবে না।
- প্রতিটি প্রশ্নের Explanation কলামে পরিষ্কার ও তথ্যনির্ভর ব্যাখ্যা লিখবে।
- প্রয়োজনে কয়েকটি প্যাসেজ বা উদ্দীপক ভিত্তিক প্রশ্ন যুক্ত করে Stem কলামের "Passage1: ..." নিয়ম ব্যবহার করো।

${schemaBlock}
${unicodeAndExportRule}`;
  }

  if (sectionId === 'exam_single') {
    const schemaBlock = `Single-Sheet Exam (CSV / Excel) শিট ও কলাম স্ট্রাকচার (অবশ্যই হুবহু অনুসরণ করবে):
1. শিটের সংখ্যা: শুধুমাত্র ১টি শিট (Single-Sheet .csv বা .xlsx)। আলাদা Courses শিট বা আলাদা প্রশ্নের শিট তৈরি করবে না।
2. জরুরি নিয়ম:
   - "Status" নামে কোনো কলাম থাকবে না! RunningDate থেকেই সিস্টেম স্বয়ংক্রিয়ভাবে Upcoming / Running / Archive নির্ধারণ করবে।
   - "Serial" কলাম অনুযায়ী এক্সাম গণনা হবে: যতগুলো রো-তে একই Serial নম্বর থাকবে, সেগুলো মিলে একটি পূর্ণাঙ্গ Exam তৈরি হবে (যেমন Serial 1-এর ২৫টি রো = Exam 1; Serial 2-এর ২৫টি রো = Exam 2)। প্রতিটি প্রশ্নের রো-তে ওই এক্সামের CourseID, Course, Serial, ExamTitle, Subject, RunningDate, Duration, Syllabus, Marks, NegMarks পূরণ থাকবে।
   - "CourseID" অন্য কোনো ফাইলের courseId-এর সাথে মিললে এক্সামগুলো সেই বিদ্যমান কোর্সে যুক্ত হবে; না মিললে "Course" কলামের নাম অনুযায়ী নতুন Exam Course তৈরি হবে।
3. কলামের নাম (Row 1-এ হুবহু এই ১৮টি কলাম থাকবে; চাইলে Opt4-এর পর Opt5 যোগ করা যাবে):
   CourseID | Course | Serial | ExamTitle | Subject | RunningDate | Duration | Syllabus | Question | Opt1 | Opt2 | Opt3 | Opt4 | Answer | Explanation | Stem | Marks | NegMarks
4. প্রতিটি কলামের নিয়ম:
   - CourseID: ছোট হাতের ইংরেজি স্লাগ (যেমন: ${courseId})
   - Course: কোর্সের শিরোনাম (যেমন: ${courseName})
   - Serial: 1, 2, 3... (প্রতিটি আলাদা এক্সামের জন্য আলাদা Serial নম্বর)
   - ExamTitle: পরীক্ষার নাম (যেমন: Model Test 01)
   - Subject: বিষয় (যেমন: English, Bangla, Full Syllabus)
   - RunningDate: অবশ্যই YYYY-MM-DD ফরম্যাটে (যেমন: ${runningDate})
   - Duration: পরীক্ষার মোট সময় মিনিটে শুধু সংখ্যা (যেমন: 30)
   - Syllabus: ওই পরীক্ষার সিলেবাস
   - Question, Opt1, Opt2, Opt3, Opt4: প্রশ্ন ও ৪টি অপশন (৫টি অপশন লাগলে Opt5 কলাম যোগ করো, না লাগলে বাদ দাও বা ফাঁকা রাখো)
   - Answer: অবশ্যই শুধু A, B, C, D (বা E) অথবা 1, 2, 3, 4 (বা 5) হতে হবে—সম্পূর্ণ উত্তর লেখা যাবে না
   - Explanation: প্রতিটি প্রশ্নের সঠিক উত্তরের বিস্তারিত ব্যাখ্যা
   - Stem: প্যাসেজ/উদ্দীপক থাকলে ১ম প্রশ্নে "Passage1: <মূল প্যাসেজ>" এবং একই প্যাসেজের পরের প্রশ্নগুলোতে শুধু "Passage1"; নাহলে ফাঁকা
   - Marks: প্রতিটি প্রশ্নের পজিটিভ নম্বর (যেমন: 1)
   - NegMarks: প্রতিটি ভুল উত্তরের নেগেটিভ মার্কিং (যেমন: 0.25 বা 0.5 বা 0)`;

    if (mode === 'with_resource') {
      return `আমি নিচে / সংযুক্ত ফাইলে আমার পরীক্ষার প্রশ্নপত্র / রিসোর্স (PDF, টেক্সট, ডকুমেন্ট বা ছবি) শেয়ার করছি।
প্রদত্ত রিসোর্স ব্যবহার করে আমাদের Memorizer অ্যাপের Single-Sheet Exam ফরম্যাটে একটি নিখুঁত .csv বা .xlsx ফাইল তৈরি করে দাও।

কোর্স নাম: ${courseName}
CourseID: ${courseId}
টপিক / বিষয়: ${topic}
প্রত্যাশিত এক্সাম ও প্রশ্ন সংখ্যা: ${count}
RunningDate (YYYY-MM-DD): ${runningDate}

রিসোর্স ব্যবহারের নির্দেশনা:
- প্রদত্ত রিসোর্স থেকে প্রশ্ন, অপশন ও সঠিক উত্তর নির্ভুলভাবে নিয়ে আসো।
- রিসোর্সটিকে প্রয়োজন অনুযায়ী ১ বা একাধিক Serial-এ ভাগ করে একেকটি Exam বানাও, প্রতিটি প্রশ্নের জন্য নির্ভরযোগ্য Explanation যোগ করো, এবং উপযুক্ত Syllabus লিখে দাও।

${schemaBlock}
${unicodeAndExportRule}

[এখানে আপনার পরীক্ষার প্রশ্নপত্র / রিসোর্স টেক্সট পেস্ট করুন অথবা PDF/ফাইল/ছবি সংযুক্ত করুন]`;
    }

    return `তুমি একজন অভিজ্ঞ পরীক্ষক ও একাডেমিক কনটেন্ট নির্মাতা। কোনো বাহ্যিক ফাইল ছাড়াই তোমার নিজের জ্ঞান ব্যবহার করে নিচের সিলেবাস অনুযায়ী মানসম্মত মডেল টেস্ট / Exam তৈরি করে আমাদের Memorizer অ্যাপের Single-Sheet Exam ফরম্যাটে সাজিয়ে দাও।

কোর্স নাম: ${courseName}
CourseID: ${courseId}
বিষয় / সিলেবাস: ${topic}
এক্সাম ও প্রশ্নের সংখ্যা: ${count}
RunningDate (YYYY-MM-DD): ${runningDate}

প্রশ্ন প্রণয়নের নির্দেশনা:
- পরীক্ষার প্রশ্নগুলো যেন প্রতিযোগিতামূলক পরীক্ষার মানের হয়, ৪টি যুক্তিসঙ্গত অপশন থাকে এবং Explanation কলামে স্পষ্ট ব্যাখ্যা থাকে।
- প্রতিটি এক্সামের উপযোগী ExamTitle, Subject ও বিস্তারিত Syllabus পূরণ করো।

${schemaBlock}
${unicodeAndExportRule}`;
  }

  if (sectionId === 'exam_multi') {
    const schemaBlock = `Multi-Sheet Exam (.xlsx) শিট ও কলাম স্ট্রাকচার (অবশ্যই হুবহু অনুসরণ করবে):
1. শিটের সংখ্যা: একাধিক শিট (Multi-Sheet .xlsx) — ন্যূনতম ২টি শিট (১টি রুটিন শিট + প্রতিটি পরীক্ষার জন্য ১টি করে প্রশ্নের শিট):
   - Sheet 1-এর নাম অবশ্যই "Exams" হবে (আলাদা "Courses" শিট তৈরির দরকার নেই)।
   - Sheet 2, 3, 4... হবে প্রতিটি পরীক্ষার আলাদা প্রশ্নের শিট। প্রতিটি প্রশ্নের শিটের ট্যাব নাম শুধুমাত্র ইংরেজি অক্ষর, সংখ্যা ও "_" (সর্বোচ্চ ৩১ ক্যারেক্টার, যেমন: "Eng_Test_01") হতে হবে এবং Sheet 1-এর "SheetName" কলামের সাথে হুবহু মিলতে হবে।
2. Sheet 1 ("Exams") এর কলাম (Row 1-এ হুবহু এই ১১টি কলাম থাকবে; কোনো ঘর ফাঁকা রাখা যাবে না, Status কলাম লাগবে না):
   ExamID | CourseID | ExamTitle | Subject | RunningDate | Duration | MarksPerQuestion | NegativeMark | SheetName | Syllabus | instruction
   - ExamID: স্থায়ী ইউনিক আইডি (যেমন: bcs47_eng_001) — একাধিক ফাইলে বা কোর্সে আইডি ইউনিক হবে এবং শিরোনাম বদলালেও আইডি বদলাবে না
   - CourseID: ছোট হাতের ইংরেজি স্লাগ (যেমন: ${courseId}; একাধিক কোর্সে দেখাতে চাইলে কমা দিয়ে: id_1, id_2)
   - ExamTitle: পরীক্ষার স্পষ্ট নাম
   - Subject: বিষয় (সব জায়গায় একই বানান রাখবে)
   - RunningDate: অবশ্যই YYYY-MM-DD Text ফরম্যাটে (যেমন: ${runningDate})
   - Duration: প্রশ্নসংখ্যা × ১ মিনিট (যেমন: ২৫টি প্রশ্ন হলে 25)
   - MarksPerQuestion: প্রশ্নপ্রতি নম্বর (ডিফল্ট 1)
   - NegativeMark: ভুল উত্তরের কাটা নম্বর, শতাংশ নয় (ডিফল্ট 0.25)
   - SheetName: সংশ্লিষ্ট প্রশ্নের শিটের হুবহু নাম (যেমন: Eng_Test_01)
   - Syllabus: পরীক্ষার বাস্তবসম্মত সিলেবাস
   - instruction: প্রশ্নসংখ্যা, সময় ও নেগেটিভ মার্ক উল্লেখসহ নির্দেশাবলি
3. Sheet 2+ (প্রতিটি "<SheetName>" প্রশ্নের শিট) এর কলাম:
   Id | Question | Opt1 | Opt2 | Opt3 | Opt4 | Opt5 | Ans | Explanation | Stem | Subject
   - Id: প্রতিটি শিটের ভেতর 1, 2, 3... (প্রকাশের পর বদলাবে না)
   - Question, Opt1..Opt4: প্রশ্ন ও ৪টি অপশন (Opt5 শুধু ৫-অপশনের প্রশ্নে, নাহলে ফাঁকা রাখো; একই প্রশ্ন দুবার নয় এবং "A ও B"-এর মতো অবস্থান-নির্ভর অপশন এড়িয়ে চলো)
   - Ans: অবশ্যই শুধু "A" থেকে "E" (ফাঁকা অপশন উত্তর হতে পারবে না; সঠিক উত্তর বিভিন্ন অপশনে ছড়িয়ে রাখবে)
   - Explanation: প্রতিটি প্রশ্নের ব্যাখ্যা অবশ্যই থাকবে
   - Stem: প্যাসেজ/পাজল হলে ১ম প্রশ্নে "Passage1: <সম্পূর্ণ টেক্সট>" এবং পরবর্তী প্রশ্নগুলোতে শুধু "Passage1" (প্রশ্নগুলো পরপর থাকবে)
   - Subject (ঐচ্ছিক, তবে মাল্টি-সাবজেক্ট মডেল টেস্টে বাধ্যতামূলক): একটি পরীক্ষায় একাধিক বিষয় থাকলে প্রতি প্রশ্নের সারিতে ওই প্রশ্নের বিষয় লিখবে (যেমন: "English", "Bangla", "Math", "GK") — অ্যাপ মার্কশিটে এই কলাম অনুযায়ী বিষয়ভিত্তিক আলাদা রেজাল্ট দেখাবে`;

    if (mode === 'with_resource') {
      return `আমি নিচে / সংযুক্ত ফাইলে আমার পরীক্ষার প্রশ্নপত্র / রিসোর্স (PDF, ডকুমেন্ট, ছবি বা টেক্সট) শেয়ার করছি।
প্রদত্ত রিসোর্স ব্যবহার করে আমাদের Memorizer অ্যাপের Multi-Sheet Exam (.xlsx) ফরম্যাটে একটি নিখুঁত একাধিক শিটযুক্ত Excel ফাইল তৈরি করে দাও।

CourseID: ${courseId}
বিষয় / টপিক: ${topic}
প্রত্যাশিত পরীক্ষা ও প্রশ্ন সংখ্যা: ${count}
RunningDate (YYYY-MM-DD): ${runningDate}

রিসোর্স ব্যবহারের নির্দেশনা:
- প্রদত্ত রিসোর্সের প্রশ্নগুলোকে প্রয়োজন অনুযায়ী এক বা একাধিক পরীক্ষায় ভাগ করো।
- Sheet 1 ("Exams")-এ সব পরীক্ষার রুটিন দাও এবং প্রতিটি পরীক্ষার জন্য আলাদা শিট ট্যাব তৈরি করে SheetName দিয়ে লিঙ্ক করো।
- রিসোর্সে ব্যাখ্যা না থাকলে নির্ভুল Explanation তৈরি করে দাও।

${schemaBlock}
${unicodeAndExportRule}

[এখানে আপনার পরীক্ষার প্রশ্নপত্র / রিসোর্স টেক্সট পেস্ট করুন অথবা PDF/ফাইল/ছবি সংযুক্ত করুন]`;
    }

    return `তুমি একজন অভিজ্ঞ পরীক্ষক ও একাডেমিক কনটেন্ট নির্মাতা। কোনো বাহ্যিক ফাইল ছাড়াই তোমার নিজের জ্ঞান ব্যবহার করে নিচের টপিকের ওপর সম্পূর্ণ Multi-Sheet Exam (.xlsx) ওয়ার্কবুক তৈরি করে দাও।

CourseID: ${courseId}
বিষয় / সিলেবাস: ${topic}
প্রত্যাশিত পরীক্ষা ও প্রশ্ন সংখ্যা: ${count}
RunningDate (YYYY-MM-DD): ${runningDate}

প্রশ্ন প্রণয়নের নির্দেশনা:
- Sheet 1 ("Exams")-এ প্রতিটি পরীক্ষার আকর্ষণীয় ExamTitle, স্পষ্ট Syllabus ও বাস্তবসম্মত instruction লিখে দাও।
- প্রতিটি পরীক্ষার প্রশ্ন শীটে মানসম্মত MCQ, সঠিক Ans (A-E বা 1-5) এবং ব্যাখ্যামূলক Explanation যুক্ত করো।

${schemaBlock}
${unicodeAndExportRule}`;
  }

  if (sectionId === 'poster') {
    const posterSchemaBlock = `Excel / CSV শিট ও কলাম স্ট্রাকচার (অবশ্যই হুবহু অনুসরণ করবে):
1. শিটের নিয়ম:
   - এক সারি (row) = একটি পূর্ণাঙ্গ Poster।
   - Excel (.xlsx) হলে প্রতিটি শিটের ট্যাব নাম হবে collection (যেমন: "আন্তর্জাতিক", "বাংলাদেশ", "অর্থনীতি")। CSV হলে ১টি শিট।
   - Row 1-এ সরাসরি কলাম হেডার থাকবে; আগে কোনো খালি বা টাইটেল সারি রাখবে না।
2. বাধ্যতামূলক ও ঐচ্ছিক কলামসমূহ (হুবহু এই বানানে):
   - Id (বাধ্যতামূলক ও অনন্য: যেমন BIMSTEC-2026-12-20; কখনোই ফাঁকা বা ডুপ্লিকেট রাখবে না, নাহলে সিস্টেম সারিটি বাদ দেবে)
   - Title (পোস্টারের সংক্ষিপ্ত ও আকর্ষণীয় শিরোনাম)
   - Source (উৎস ও তারিখ, যেমন: প্রথম আলো • ২০ ডিসেম্বর ২০২৬)
   - Group (বিষয়/সংগ্রহের নাম, যেমন: আন্তর্জাতিক)
   - MainIdea (মূল বার্তা — ১-২ লাইনের স্পষ্ট সারসংক্ষেপ)
   - Fact1, Fact2, Fact3, Fact4 (প্রতিটি অবশ্যই "সংখ্যা বা মান | লেবেল" ফরম্যাটে, যেমন: ১৯৯৭ | প্রতিষ্ঠা ; ৭ | সদস্য দেশ — খালি থাকলে ফাঁকা রাখো)
   - Keywords (কমা দিয়ে আলাদা মূল শব্দ, যেমন: BIMSTEC, কানেক্টিভিটি, বাণিজ্য)
   - Sec1_Head, Sec1_Text থেকে Sec8_Head, Sec8_Text পর্যন্ত (প্রতিটি সেকশনের হেডিং ও সংক্ষিপ্ত মূল লেখা; যেগুলো প্রয়োজন নেই সেগুলো ফাঁকা রাখো)
   - Table ("কী: মান ; কী২: মান২" ফরম্যাটে, যেমন: বাংলাদেশ: বাণিজ্য ও পরিবহন ; ভারত: নিরাপত্তা ও জ্বালানি)
   - ExamPoints (প্রতিটি পয়েন্ট আলাদা লাইনে / Alt+Enter দিয়ে লিখবে, যেমন:
     সদর দপ্তর: ঢাকা, বাংলাদেশ
     সদস্য সংখ্যা: ৭টি দেশ)
   - Opinion (সমাপনী মতামত / সম্পাদকীয় বিশ্লেষণ — ১-২ লাইন)
3. খালি কলামের নিয়ম:
   - যেসব তথ্য নেই সেসব সেল সম্পূর্ণ ফাঁকা রাখবে ("N/A" বা "-" লিখবে না)।`;

    if (mode === 'with_resource') {
      return `আমি নিচে / সংযুক্ত ফাইলে আমার সম্পাদকীয়, নিউজ আর্টিকেল বা স্টাডি রিসোর্স (PDF, ডকুমেন্ট, ছবি বা টেক্সট) শেয়ার করছি।
প্রদত্ত রিসোর্স বিশ্লেষণ করে আমাদের Memorizer অ্যাপের Posters ফরম্যাটে একটি নিখুঁত Excel (.xlsx বা .csv) ফাইল তৈরি করে দাও।

বিষয় / সংগ্রহ (Sheet Name): ${topic}
প্রত্যাশিত পোস্টার সংখ্যা: ${count}

রিসোর্স ব্যবহারের নির্দেশনা:
- প্রদত্ত রিসোর্সের মূল তথ্য, পরিসংখ্যান, তারিখ ও পরীক্ষার উপযোগী পয়েন্টগুলো কোনো তথ্য বাদ না দিয়ে পরিষ্কারভাবে পোস্টারে সাজাও।
- প্রতিটি পোস্টারের জন্য আলাদা, অর্থবহ ও অনন্য Id তৈরি করো (যেমন: TOPIC-YYYY-MM-DD বা SHORTCODE-01)।
- Fact1..Fact4-এ সবচেয়ে গুরুত্বপূর্ণ সংখ্যা/সাল/তথ্য "মান | লেবেল" আকারে দাও এবং ExamPoints-এ BCS/ব্যাংক/প্রতিযোগিতামূলক পরীক্ষায় আসার মতো পয়েন্টগুলো আলাদা লাইনে সাজাও।

${posterSchemaBlock}
${unicodeAndExportRule}

[এখানে আপনার সম্পাদকীয় / আর্টিকেল / রিসোর্স টেক্সট পেস্ট করুন অথবা PDF/ফাইল/ছবি সংযুক্ত করুন]`;
    }

    return `তুমি একজন অভিজ্ঞ সম্পাদকীয় বিশ্লেষক ও BCS/ব্যাংক পরীক্ষার কনটেন্ট ডিজাইনার। কোনো বাহ্যিক ফাইল ছাড়াই তোমার জ্ঞান ব্যবহার করে নিচের বিষয়ের ওপর উচ্চমানের, ভিজ্যুয়ালি পড়ার উপযোগী Study Posters তৈরি করে আমাদের Memorizer অ্যাপের ফরম্যাটে সাজিয়ে দাও।

বিষয় / সংগ্রহ (Sheet Name): ${topic}
প্রত্যাশিত পোস্টার সংখ্যা: ${count}

কনটেন্ট মানদণ্ড:
- প্রতিটি পোস্টার যেন এক নজরে মনে রাখার মতো হয়: শক্তিশালী MainIdea, তথ্যনির্ভর Fact1..Fact4, গোছানো Sec1..Sec8, তুলনামূলক Table, এবং পরীক্ষামুখী ExamPoints।
- প্রতিটি পোস্টারের Id অবশ্যই ইউনিক ও অর্থবহ হবে (কোনো ডুপ্লিকেট বা খালি Id নয়)।
- সব বাংলা লেখা সহজ, নির্ভুল ও প্রাঞ্জল UTF-8 Unicode ফরম্যাটে লিখবে।

${posterSchemaBlock}
${unicodeAndExportRule}`;
  }

  // E-Book ('book')
  const bookStructureBlock = `ফাইল ও ফরম্যাটিং নিয়ম (গুরুত্বপূর্ণ):
1. ফরম্যাট: এটি কোনো Excel ফাইল নয়—তাই কোনো Excel কলাম বা শিট থাকবে না। সরাসরি UTF-8 Unicode Markdown (.md) অথবা পরিষ্কার HTML (.html) ফরম্যাটে আউটপুট তৈরি করবে।
2. স্ট্রাকচার ও হেডিং:
   - প্রতিটি অধ্যায় (Chapter) শুরু করবে "# Chapter N: <অধ্যায়ের নাম>" (HTML হলে <h1>) দিয়ে।
   - প্রতিটি উপ-বিষয় (Sub-topic) লিখবে "## N.1 <টপিকের নাম>" (HTML হলে <h2>) দিয়ে—যেন শিক্ষার্থীরা সার্চ করে বা Exam/QB-এর Linked Ebook থেকে সরাসরি সঠিক প্যাসেজ ও পেজে জাম্প করতে পারে।
   - গুরুত্বপূর্ণ সংজ্ঞা, সূত্র, উদাহরণ ও পরীক্ষার টিপস বুলেট পয়েন্ট ও বোল্ড কীওয়ার্ড দিয়ে পরিষ্কারভাবে সাজাও।
3. এনকোডিং ও ভাষা:
   - সব বাংলা লেখা অবশ্যই UTF-8 Unicode (Avro/Noto Sans Bengali স্ট্যান্ডার্ড) হবে—কোনো Bijoy/ANSI টেক্সট ব্যবহার করবে না।`;

  if (mode === 'with_resource') {
    return `আমি নিচে / সংযুক্ত ফাইলে আমার বইয়ের নোট বা স্টাডি রিসোর্স (PDF, ডকুমেন্ট, ছবি বা টেক্সট) শেয়ার করছি।
প্রদত্ত রিসোর্সটিকে সুশৃঙ্খল অধ্যায় ও টপিকে সাজিয়ে আমাদের Memorizer অ্যাপের E-Book Reader-এর উপযোগী একটি পরিষ্কার HTML (.html) বা Markdown (.md) ইবুক তৈরি করে দাও।

বইয়ের বিষয় / শিরোনাম: ${topic}
অধ্যায় / বিন্যাস নির্দেশনা: ${count}

রিসোর্স ব্যবহারের নির্দেশনা:
- রিসোর্সের সব গুরুত্বপূর্ণ তথ্য, প্যাসেজ ও উদাহরণ অক্ষুণ্ণ রাখবে, তবে এলোমেলো টেক্সটগুলোকে অধ্যায় (#) ও সাব-টপিক (##) আকারে পরিপাটিভাবে সাজাবে।
- কঠিন ধারণাগুলোর পাশে সংক্ষিপ্ত মূল পয়েন্ট বা সারসংক্ষেপ যোগ করো যাতে ইবুক রিডারে পড়তে ও হাইলাইট করতে সুবিধা হয়।

${bookStructureBlock}

[এখানে আপনার রিসোর্স টেক্সট পেস্ট করুন অথবা PDF/ফাইল/ছবি সংযুক্ত করুন]`;
  }

  return `তুমি একজন অভিজ্ঞ পাঠ্যবই লেখক ও সম্পাদক। কোনো বাহ্যিক ফাইল ছাড়াই তোমার নিজের জ্ঞান ব্যবহার করে নিচের বিষয়ের ওপর একটি সুবিন্যস্ত, পড়ার উপযোগী ও পরীক্ষামুখী E-Book কনটেন্ট তৈরি করে দাও।

বইয়ের বিষয় / শিরোনাম: ${topic}
প্রত্যাশিত অধ্যায় / পরিমাণ: ${count}

বিষয়বস্তু লেখার নির্দেশনা:
- প্রতিটি অধ্যায়ে পরিষ্কার ভূমিকা, মূল আলোচনা, গুরুত্বপূর্ণ উদাহরণ, সাধারণ ভুল/ব্যতিক্রম এবং সংক্ষিপ্ত রিক্যাপ রাখো।
- কীওয়ার্ড ও মূল টার্মগুলো স্পষ্টভাবে লিখবে যাতে পরীক্ষার মার্কশিট থেকে E-Book Explanation ম্যাচিং ও হাইলাইট নিখুঁতভাবে কাজ করে।

${bookStructureBlock}`;
}
