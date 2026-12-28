import * as XLSX from 'xlsx';
import { addDaysToDateString, getTodayDateString } from '../utils/examDate';

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function downloadWorkbook(wb: XLSX.WorkBook, filename: string) {
  const arrayBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const blob = new Blob([arrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBlobDownload(blob, filename);
}

function downloadCsvFromSheet(ws: XLSX.WorkSheet, filename: string) {
  const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(ws);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, filename);
}

/* ============================================================
 * 1. Course Template (.xlsx / .csv)
 * ============================================================ */
export const COURSE_TEMPLATE_HEADERS = [
  'Id',
  'place1:Word',
  'place2:Meaning',
  'place3:Synonyms',
  'place4:Example',
  'place5:Mnemonic',
  'group1:Topic',
  'group2:Level',
];

const COURSE_SAMPLE_ROWS = [
  {
    Id: 1,
    'place1:Word': 'Ubiquitous',
    'place2:Meaning': 'সর্বব্যাপী / Present, appearing, or found everywhere',
    'place3:Synonyms': 'Omnipresent, Pervasive, Universal',
    'place4:Example': 'Smartphones have become ubiquitous in modern education.',
    'place5:Mnemonic': 'Ubi (everywhere) + quitous -> seen everywhere you go.',
    'group1:Topic': 'GRE High Frequency',
    'group2:Level': 'Intermediate',
  },
  {
    Id: 2,
    'place1:Word': 'Ephemeral',
    'place2:Meaning': 'ক্ষণস্থায়ী / Lasting for a very short time',
    'place3:Synonyms': 'Transient, Fleeting, Momentary',
    'place4:Example': 'Fame on social media is often ephemeral.',
    'place5:Mnemonic': 'E-funeral -> reminds us life is short and fleeting.',
    'group1:Topic': 'GRE High Frequency',
    'group2:Level': 'Advanced',
  },
  {
    Id: 3,
    'place1:Word': 'অক্ষিগোলক',
    'place2:Meaning': 'চোখের তারা / Eyeball',
    'place3:Synonyms': 'নেত্র, চক্ষু, নয়ন, লোচন',
    'place4:Example': 'চিকিৎসক সতর্কতার সাথে রোগীর অক্ষিগোলক পরীক্ষা করলেন।',
    'place5:Mnemonic': 'অক্ষি (চোখ) + গোলক (গোল আকৃতি)',
    'group1:Topic': 'বাংলা সমার্থক শব্দ',
    'group2:Level': 'BCS',
  },
];

export function downloadCourseTemplate(format: 'xlsx' | 'csv') {
  const ws = XLSX.utils.json_to_sheet(COURSE_SAMPLE_ROWS, {
    header: COURSE_TEMPLATE_HEADERS,
  });
  if (format === 'csv') {
    downloadCsvFromSheet(ws, 'Memorizer_Course_Template.csv');
    return;
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Vocabulary');
  downloadWorkbook(wb, 'Memorizer_Course_Template.xlsx');
}

/* ============================================================
 * 2. Question Bank Template (Multi-Sheet .xlsx / .csv)
 * ============================================================ */
export const QB_TEMPLATE_HEADERS = [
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
];

const QB_ENGLISH_ROWS = [
  {
    Id: 1,
    Question: 'Choose the word most nearly opposite in meaning to "LUCID".',
    Opt1: 'Clear',
    Opt2: 'Obscure',
    Opt3: 'Bright',
    Opt4: 'Simple',
    Opt5: '',
    Ans: 'B',
    Explanation: 'Lucid means expressed clearly; its antonym is Obscure (unclear or hard to understand).',
    Stem: '',
    'filter1:Subject': 'Vocabulary',
    'filter2:Year': 'BCS 45',
  },
  {
    Id: 2,
    Question: 'According to the passage, what is the primary driver of urban heat islands?',
    Opt1: 'Excessive rainfall in coastal cities',
    Opt2: 'Heat-absorbing concrete and asphalt surfaces',
    Opt3: 'High-altitude wind currents',
    Opt4: 'Subterranean river systems',
    Opt5: '',
    Ans: 'B',
    Explanation: 'The passage explicitly states that concrete and asphalt retain solar radiation.',
    Stem: 'Passage1: Urban areas often experience higher temperatures than surrounding rural regions because dense concrete buildings and asphalt roads absorb and re-emit solar heat throughout the day.',
    'filter1:Subject': 'Reading Comprehension',
    'filter2:Year': 'IBA Practice',
  },
  {
    Id: 3,
    Question: 'Which solution is implied by the passage to reduce urban heat?',
    Opt1: 'Replacing green parks with parking lots',
    Opt2: 'Increasing reflective surfaces and tree canopy',
    Opt3: 'Eliminating public transit',
    Opt4: 'Building taller glass towers only',
    Opt5: '',
    Ans: 'B',
    Explanation: 'Countering heat absorption requires vegetative shade and reflective surfaces.',
    Stem: 'Passage1',
    'filter1:Subject': 'Reading Comprehension',
    'filter2:Year': 'IBA Practice',
  },
];

const QB_ANALYTICAL_ROWS = [
  {
    Id: 1,
    Question: 'If all A are B, and no B are C, which statement MUST be true?',
    Opt1: 'Some A are C',
    Opt2: 'No A are C',
    Opt3: 'All C are A',
    Opt4: 'Some C are B',
    Opt5: '',
    Ans: '2',
    Explanation: 'Since A is a subset of B and B is disjoint from C, no A can be in C. Note: numeric Ans (1-5) also works.',
    Stem: 'Puzzle1: Five candidates (P, Q, R, S, T) attend interviews from Monday to Friday. P goes before R, and Q goes immediately after S.',
    'filter1:Subject': 'Analytical Ability',
    'filter2:Year': 'GRE Set 1',
  },
  {
    Id: 2,
    Question: 'Which candidate CANNOT go on Monday in the interview schedule?',
    Opt1: 'P',
    Opt2: 'S',
    Opt3: 'Q',
    Opt4: 'T',
    Opt5: '',
    Ans: 'C',
    Explanation: 'Q goes immediately after S, so Q cannot be first on Monday.',
    Stem: 'Puzzle1',
    'filter1:Subject': 'Analytical Ability',
    'filter2:Year': 'GRE Set 1',
  },
];

export function downloadQbTemplate(format: 'xlsx' | 'csv') {
  const wsEnglish = XLSX.utils.json_to_sheet(QB_ENGLISH_ROWS, {
    header: QB_TEMPLATE_HEADERS,
  });
  if (format === 'csv') {
    downloadCsvFromSheet(wsEnglish, 'Memorizer_QuestionBank_Template.csv');
    return;
  }
  const wsAnalytical = XLSX.utils.json_to_sheet(QB_ANALYTICAL_ROWS, {
    header: QB_TEMPLATE_HEADERS,
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsEnglish, 'English');
  XLSX.utils.book_append_sheet(wb, wsAnalytical, 'Analytical');
  downloadWorkbook(wb, 'Memorizer_QuestionBank_Template.xlsx');
}

/* ============================================================
 * 3. Exam Workbook Templates (Multi-Sheet .xlsx & Single .csv)
 * ============================================================ */
export const EXAM_COURSES_HEADERS = [
  'CourseId',
  'CourseTitle',
  'Description',
];

export const EXAM_ROUTINE_HEADERS = [
  'ExamID',
  'CourseID',
  'Course',
  'Serial',
  'ExamTitle',
  'Subject',
  'RunningDate',
  'Duration',
  'MarksPerQuestion',
  'NegativeMark',
  'SheetName',
  'Syllabus',
  'instruction',
];

export const EXAM_QUESTIONS_HEADERS = [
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
  'Subject',
];

export const EXAM_CSV_HEADERS = [
  'ExamID',
  'Id',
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
  'Opt5',
  'Answer',
  'Explanation',
  'Stem',
  'Marks',
  'NegMarks',
];

export function downloadExamMultiSheetTemplate() {
  const today = getTodayDateString();
  const upcomingDate = addDaysToDateString(today, 2);

  const routineRows = [
    {
      ExamID: 'bcs47_eng_001',
      CourseID: 'bcs_47_preliminary',
      Course: 'BCS 47 Preliminary',
      Serial: 1,
      ExamTitle: 'BCS 47 English Grammar Test 01',
      Subject: 'English',
      RunningDate: today,
      Duration: 30,
      MarksPerQuestion: 1,
      NegativeMark: 0.25,
      SheetName: 'BCS_Eng_01',
      Syllabus: 'Parts of Speech, Clauses, Voice, Narration, Idioms',
      instruction: '৩টি প্রশ্ন, ৩০ মিনিট, প্রতিটি সঠিক উত্তরে ১ নম্বর, ভুল উত্তরে ০.২৫ কাটা যাবে।',
    },
    {
      ExamID: 'bcs47_ban_001',
      CourseID: 'bcs_47_preliminary, bank_combined',
      Course: 'BCS 47 Preliminary',
      Serial: 2,
      ExamTitle: 'Common Bangla & Literature Model Test 01',
      Subject: 'Bangla',
      RunningDate: upcomingDate,
      Duration: 30,
      MarksPerQuestion: 1,
      NegativeMark: 0.25,
      SheetName: 'BCS_Ban_01',
      Syllabus: 'সমাস, কারক, বাংলা বাগধারা ও বানান শুদ্ধি',
      instruction: 'Use comma-separated CourseIDs (e.g. bcs_47_preliminary, bank_combined) to show an exam in multiple courses.',
    },
  ];

  const engQuestions = [
    {
      Id: 1,
      Question: 'Identify the correct passive form of "Who taught you English?"',
      Opt1: 'By whom were you taught English?',
      Opt2: 'By whom was you taught English?',
      Opt3: 'Who were you taught English by?',
      Opt4: 'Whom were you taught English?',
      Opt5: '',
      Ans: 'A',
      Explanation: 'Interrogative "Who" changes to "By whom" with plural auxiliary "were" for "you".',
      Stem: '',
      Subject: 'English',
    },
    {
      Id: 2,
      Question: 'The phrase "once in a blue moon" means:',
      Opt1: 'Very frequently',
      Opt2: 'Very rarely',
      Opt3: 'During midnight',
      Opt4: 'Without warning',
      Opt5: '',
      Ans: 'B',
      Explanation: '"Once in a blue moon" is an idiom meaning something that happens very rarely.',
      Stem: '',
      Subject: 'English',
    },
    {
      Id: 3,
      Question: 'Which of the following words is spelled correctly? (5-option sample)',
      Opt1: 'Accomodation',
      Opt2: 'Acommodation',
      Opt3: 'Accommodation',
      Opt4: 'Accommadation',
      Opt5: 'Acomodation',
      Ans: 'C',
      Explanation: 'Accommodation has double "c" and double "m".',
      Stem: '',
      Subject: 'English',
    },
  ];

  const banQuestions = [
    {
      Id: 1,
      Question: '"অগ্নি" শব্দের সমার্থক শব্দ কোনটি?',
      Opt1: 'পাবক',
      Opt2: 'সলিল',
      Opt3: 'সমীরণ',
      Opt4: 'তটিনী',
      Opt5: '',
      Ans: 'A',
      Explanation: 'পাবক, অনল, বহ্নি, হুতাশন হলো অগ্নির সমার্থক শব্দ।',
      Stem: '',
      Subject: 'Bangla',
    },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(routineRows, { header: EXAM_ROUTINE_HEADERS }),
    'Exams'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(engQuestions, { header: EXAM_QUESTIONS_HEADERS }),
    'BCS_Eng_01'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(banQuestions, { header: EXAM_QUESTIONS_HEADERS }),
    'BCS_Ban_01'
  );

  downloadWorkbook(wb, 'Memorizer_Exam_Course_Template.xlsx');
}

function buildSingleSheetSampleWorksheet() {
  const today = getTodayDateString();
  const upcomingDate = addDaysToDateString(today, 2);
  const rows = [
    {
      ExamID: 'bcs47_quick_01',
      Id: 1,
      CourseID: 'bcs_47_preliminary',
      Course: 'BCS 47 Preliminary',
      Serial: 1,
      ExamTitle: 'BCS 47 Quick Practice 01',
      Subject: 'English',
      RunningDate: today,
      Duration: 20,
      Syllabus: 'Prepositions & Reading Comprehension',
      Question: 'He is proficient ___ English.',
      Opt1: 'at',
      Opt2: 'in',
      Opt3: 'on',
      Opt4: 'for',
      Opt5: '',
      Answer: 'B',
      Explanation: 'Use "proficient in" a subject or skill.',
      Stem: 'Passage1: Proficiency in English requires consistent reading and practice of grammar structures.',
      Marks: 1,
      NegMarks: 0.25,
    },
    {
      ExamID: 'bcs47_quick_01',
      Id: 2,
      CourseID: 'bcs_47_preliminary',
      Course: 'BCS 47 Preliminary',
      Serial: 1,
      ExamTitle: 'BCS 47 Quick Practice 01',
      Subject: 'English',
      RunningDate: today,
      Duration: 20,
      Syllabus: 'Prepositions & Reading Comprehension',
      Question: 'According to the passage, what builds proficiency in English?',
      Opt1: 'Consistent reading and grammar practice',
      Opt2: 'Memorizing random dates',
      Opt3: 'Ignoring vocabulary',
      Opt4: 'Skipping comprehension',
      Opt5: '',
      Answer: 'A',
      Explanation: 'The passage highlights consistent reading and grammar practice.',
      Stem: 'Passage1',
      Marks: 1,
      NegMarks: 0.25,
    },
    {
      ExamID: 'bcs47_ban_02',
      Id: 1,
      CourseID: 'bcs_47_preliminary',
      Course: 'BCS 47 Preliminary',
      Serial: 2,
      ExamTitle: 'BCS 47 Bangla Practice 02',
      Subject: 'Bangla',
      RunningDate: upcomingDate,
      Duration: 25,
      Syllabus: 'সমার্থক শব্দ ও বাগধারা',
      Question: '"কপোল" শব্দের অর্থ কী?',
      Opt1: 'কপাল',
      Opt2: 'গাল',
      Opt3: 'চোখ',
      Opt4: 'নাক',
      Opt5: '',
      Answer: 'B',
      Explanation: 'কপোল অর্থ গাল বা গণ্ডদেশ।',
      Stem: '',
      Marks: 1,
      NegMarks: 0.25,
    },
  ];

  return XLSX.utils.json_to_sheet(rows, { header: EXAM_CSV_HEADERS });
}

export function downloadExamSingleSheetCsvTemplate() {
  const ws = buildSingleSheetSampleWorksheet();
  downloadCsvFromSheet(ws, 'Memorizer_Exam_SingleSheet_Template.csv');
}

export function downloadExamSingleSheetExcelTemplate() {
  const ws = buildSingleSheetSampleWorksheet();
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Exams');
  downloadWorkbook(wb, 'Memorizer_Exam_SingleSheet_Template.xlsx');
}

/* ============================================================
 * 4. E-Book Starter Templates (.html / .md)
 * ============================================================ */
export function downloadBookStarterTemplate(format: 'html' | 'md') {
  if (format === 'html') {
    const html = `<!doctype html>
<html lang="bn">
<head>
  <meta charset="UTF-8" />
  <title>Memorizer E-Book Template</title>
</head>
<body>
  <h1>Chapter 1: Getting Started (প্রথম অধ্যায়)</h1>
  <p>Always save Bangla content in <strong>UTF-8 Unicode</strong> (Avro / SolaimanLipi / Noto Sans Bengali) so the Android reader displays Bengali fonts cleanly.</p>

  <h2>1.1 Key Highlights</h2>
  <ul>
    <li>Use clear Heading 1 and Heading 2 tags for structured navigation.</li>
    <li>Keep filenames clean, e.g. <code>BCS Bangla Literature Guide.html</code>.</li>
  </ul>

  <h1>Chapter 2: Sample Study Notes</h1>
  <p>বাংলা সাহিত্যের প্রাচীন যুগের একমাত্র নিদর্শন চর্যাপদ। এটি ১৯০৭ সালে নেপালের রাজদরবারের গ্রন্থাগার থেকে মহামহোপাধ্যায় হরপ্রসাদ শাস্ত্রী আবিষ্কার করেন।</p>
</body>
</html>
`;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
    triggerBlobDownload(blob, 'Memorizer_Book_Starter_Template.html');
    return;
  }

  const md = `# Memorizer E-Book Starter Guide (Unicode UTF-8)

## Chapter 1: Formatting Checklist
- Save text in **UTF-8 Unicode** (never legacy ANSI/Bijoy encoding).
- File name becomes the Book Title in the Memorizer app (e.g. \`BCS Bangla Literature Guide.docx\`).
- Use clear \`# Heading 1\` and \`## Heading 2\` styles in Google Docs / Word / Markdown.
- Summary splitting:
  - DOCX: Separate each poster/summary using either a standalone \`###SUMMARY###\` line (takes precedence and is hidden) OR top-level \`Heading 1\` (excluding document Title style). Do not split on Heading 2, Heading 3, or bold subheadings.
  - PDF: Use standalone \`###SUMMARY###\` lines.

## Chapter 2: Sample Unicode Bangla Passage
বাংলা ভাষার আদি নিদর্শন চর্যাপদ। ড. মুহম্মদ শহীদুল্লাহর মতে চর্যাপদের রচনাকাল ৬৫০ থেকে ১২০০ খ্রিস্টাব্দ।
`;
  const blob = new Blob(['\uFEFF' + md], { type: 'text/markdown;charset=utf-8;' });
  triggerBlobDownload(blob, 'Memorizer_Book_Starter_Template.md');
}
