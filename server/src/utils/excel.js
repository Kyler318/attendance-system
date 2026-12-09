const path = require('path');
const ExcelJS = require('exceljs');

// 學校提供嘅正式範本檔案(「26-27上普中各班分紙(交分使用).xlsx」),匯出時直接讀取呢個檔案嚟填資料,
// 唔再用程式碼重畫版面 —— 保證匯出出嚟嘅格式、字型、公式、邊框同範本一模一樣。
const TEMPLATE_PATH = path.join(__dirname, '..', 'templates', 'class-export-template.xlsx');

// 範本入面固定嘅欄位置(對應「出席分」C~R、「表現分」T~AP、「堂課分」AR~BH、平均分、測驗欄)
const TEMPLATE_LAYOUT = {
  headerRows: 4,
  templateStudentRows: 30, // 範本原本有 30 行學生 (第 5~34 行)
  attendanceStart: 3, // C
  attendanceAvgCol: 19, // S
  performanceStart: 20, // T (亦都係「科目」數值格嘅位置)
  performanceAvgCol: 43, // AQ
  lessonStart: 44, // AR
  lessonAvgCol: 61, // BI
  testCol: 62, // BJ (亦都係「導師」標籤所在嘅最後一欄)
};

// ---------- 匯入花名冊 ----------
// 格式(同用戶提供嘅圖片一致):第 5 行開始,A 欄 = 學號,B 欄 = 姓名,讀到姓名空白為止
function parseRosterSheet(sheet) {
  const students = [];
  const startRow = 5;
  let row = startRow;
  let blankStreak = 0;
  while (blankStreak < 5 && row < startRow + 500) {
    const nameCell = sheet.getCell(`B${row}`);
    const seatCell = sheet.getCell(`A${row}`);
    const name = (nameCell.value ?? '').toString().trim();
    if (!name) {
      blankStreak += 1;
      row += 1;
      continue;
    }
    blankStreak = 0;
    const seatRaw = seatCell.value;
    const seatNo = Number(seatRaw) || students.length + 1;
    students.push({ seatNo, name });
    row += 1;
  }
  return students;
}

async function parseRosterBuffer(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error('Excel 檔案入面搵唔到工作表');
  const students = parseRosterSheet(sheet);
  if (students.length === 0) throw new Error('喺 B 欄(第 5 行開始)搵唔到任何學生姓名');
  return students;
}

// 批量匯入:一個 Excel 入面可以有多個工作表,每個工作表名就係對應嘅班級名
// (同匯出範本嘅分頁命名方式一致,例如工作表名 "2A" 就會匯入去班級名叫 "2A" 嗰班)
async function parseRosterWorkbookSheets(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  if (workbook.worksheets.length === 0) throw new Error('Excel 檔案入面搵唔到任何工作表');
  return workbook.worksheets.map((sheet) => ({
    className: (sheet.name || '').trim(),
    students: parseRosterSheet(sheet),
  }));
}

// ---------- 匯出點名/評分表 ----------
// 版面對齊學校原本嘅範本:「26-27上普中各班分紙(交分使用).xlsx」
// attendanceDates / performanceDates / lessonDates: 各自獨立、已排序嘅日期字串陣列 (YYYY-MM-DD)
//   (出席、表現、堂課三組唔一定同一組日期,所以分開計,對應範本入面三組唔同闊度嘅日期欄)
const EXEMPT_MARK = '豁';
const HOLIDAY_REASON_LABEL = { activity: '專題活動日', weather: '天氣原因', school: '學校假期' };

// 澳門 / 香港時間嘅今日(伺服器喺 UTC 都唔會計錯日)
function localToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Macau' }).format(new Date());
}
const SCORE_COL_WIDTH = 4.6;

// 任何舊格式嘅日期 -> '25/3'(日/月,唔補零)
// 支援 'YYYY-MM-DD'、'YYYY/M/D'、帶時間嘅 ISO 字串,同埋 Date 物件
function formatDayMonth(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getDate()}/${value.getMonth() + 1}`;
  }
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(String(value).trim());
  if (!m) return String(value);
  return `${Number(m[3])}/${Number(m[2])}`;
}

// 匯出檔名:「班級_科目.xlsx」,去走 Windows 檔名唔接受嘅字元
function exportFileName(className, subjectName) {
  const base = [className, subjectName].filter(Boolean).join('_') || '匯出';
  return `${base.replace(/[\\/:*?"<>|]/g, '_').trim()}.xlsx`;
}

// 設定下載標頭,支援中文檔名(RFC 5987),舊瀏覽器就用 ASCII 後備名
function setExportHeaders(res, fileName) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="export.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
}

function sanitizeSheetName(name) {
  const cleaned = String(name || '').replace(/[\\/*?:[\]]/g, '_').trim().slice(0, 31);
  return cleaned || '工作表';
}

// 日期欄唔夠就擴展範本:喺每組「平均分」欄前面插入欄。回傳擴展後嘅欄位置
function expandTemplateColumns(sheet, counts) {
  const L = { ...TEMPLATE_LAYOUT };
  const groups = [
    { key: 'lesson', start: 'lessonStart', avg: 'lessonAvgCol' },
    { key: 'performance', start: 'performanceStart', avg: 'performanceAvgCol' },
    { key: 'attendance', start: 'attendanceStart', avg: 'attendanceAvgCol' },
  ];
  const extras = groups.map((g) => Math.max(0, (counts[g.key] || 0) - (L[g.avg] - L[g.start])));
  if (extras.every((n) => n === 0)) return L;

  // 標題列(第 3~4 行)嘅合併格 exceljs 插欄時唔會跟住移,先拆開,插完再按新位置合併返
  const mergedCols = [L.attendanceAvgCol, L.performanceAvgCol, L.lessonAvgCol, L.testCol];
  for (const c of mergedCols) sheet.unMergeCells(3, c, 4, c);

  const lastRow = TEMPLATE_LAYOUT.headerRows + TEMPLATE_LAYOUT.templateStudentRows;
  groups.forEach((g, i) => {
    const n = extras[i];
    if (!n) return;
    const at = L[g.avg];
    const srcCol = at - 1;
    const width = sheet.getColumn(srcCol).width;
    sheet.spliceColumns(at, 0, ...Array.from({ length: n }, () => []));
    for (let k = 0; k < n; k += 1) {
      const c = at + k;
      sheet.getColumn(c).width = width;
      for (let r = 1; r <= lastRow; r += 1) {
        const src = sheet.getCell(r, srcCol);
        sheet.getCell(r, c).style = { ...src.style };
      }
    }
    // 呢組之後嘅欄全部向右移 n 格
    for (const key of Object.keys(L)) {
      if (key.endsWith('Col') || key.endsWith('Start')) {
        if (L[key] >= at) L[key] += n;
      }
    }
  });

  for (const c of [L.attendanceAvgCol, L.performanceAvgCol, L.lessonAvgCol, L.testCol]) sheet.mergeCells(3, c, 4, c);
  return L;
}

async function buildClassExportWorkbook({
  className,
  subjectName,
  homeroomTeacher,
  students,
  attendanceDates,
  performanceDates,
  lessonDates,
  attendanceMap,
  performanceMap,
  lessonScoreMap,
  exemptMap,
  tests,
  holidays,
  maxSeatNo,
  today,
}) {
  exemptMap = new Map(exemptMap || []);
  attendanceDates = attendanceDates || [];
  performanceDates = performanceDates || [];
  lessonDates = lessonDates || [];

  // 放假日子:匯出時三組都加返嗰日,全班寫「豁」。已經有點名記錄嘅日子(即係最後有上堂)唔當放假;
  // 未到嘅放假日子唔加,免得學期中途匯出多咗一堆空欄
  const holidayReason = new Map();
  const cutoff = today || localToday();
  const recorded = new Set(attendanceDates);
  for (const h of holidays || []) {
    if (h.date > cutoff || recorded.has(h.date)) continue;
    holidayReason.set(h.date, h.reason);
    exemptMap.set(h.date, new Set(students.map((s) => s.id)));
  }
  if (holidayReason.size) {
    const withHolidays = (list) => Array.from(new Set([...list, ...holidayReason.keys()])).sort();
    attendanceDates = withHolidays(attendanceDates);
    performanceDates = withHolidays(performanceDates);
    lessonDates = withHolidays(lessonDates);
  }

  const { headerRows, templateStudentRows } = TEMPLATE_LAYOUT;

  // 每次都由乾淨嘅範本檔案讀入,咁先至保證版面、字型、公式、邊框、凍結窗格等完全同原檔一樣
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(TEMPLATE_PATH);
  const sheet = workbook.worksheets[0];
  sheet.name = sanitizeSheetName(className);

  // 範本嘅日期欄數量係固定嘅(出席16欄/表現23欄/堂課17欄)。日期多過範本容量就喺「平均分」欄前面
  // 插入新欄,樣式複製返隔籬嗰欄,其他欄位(平均分、測驗)自動向右移。由右邊嗰組開始插,左邊嘅欄號先唔會變。
  const layout = expandTemplateColumns(sheet, {
    attendance: attendanceDates.length,
    performance: performanceDates.length,
    lesson: lessonDates.length,
  });
  const { attendanceStart, attendanceAvgCol, performanceStart, performanceAvgCol, lessonStart, lessonAvgCol, testCol } = layout;

  // Row 2: 班級 / 科目 / 導師 (「科目:」「導師:」呢兩個標籤範本已經有,只填返數值)
  sheet.getCell(2, 1).value = `班級:${className}`;
  sheet.getCell(2, performanceStart).value = subjectName || '';
  sheet.getCell(2, testCol).value = `導師:${homeroomTeacher || ''}`;

  // 分數 / 日期格:範本本身好窄(約 3 字元)兼且有「0_ 」數字格式(尾部預留空位),
  // 「100」或者日期放唔落就會顯示 ###。統一調闊少少、去走尾部空位,再開「縮小以適合欄寬」,
  // 保證任何分數都唔會變 ###,而且唔會破壞範本原有嘅邊框同字型
  const scoreRanges = [
    [attendanceStart, attendanceAvgCol - 1],
    [performanceStart, performanceAvgCol - 1],
    [lessonStart, lessonAvgCol - 1],
  ];
  for (const [from, to] of scoreRanges) {
    for (let c = from; c <= to; c += 1) {
      const col = sheet.getColumn(c);
      if (!col.width || col.width < SCORE_COL_WIDTH) col.width = SCORE_COL_WIDTH;
    }
  }
  // exceljs 嘅儲存格會共用同一個 style 物件,要先複製一份先改,唔係會連帶改到其他格
  const fitCell = (cell, numFmt) => {
    cell.style = { ...cell.style };
    cell.numFmt = numFmt;
    cell.alignment = { ...(cell.alignment || {}), horizontal: 'center', vertical: 'middle', shrinkToFit: true, wrapText: false };
  };

  // Row 4: 日期欄,格式統一為「日/月」(例如 25/3),用文字寫入,喺任何 Excel 地區設定都顯示一樣
  const writeDates = (startCol, endCol, dateList) => {
    for (let c = startCol; c <= endCol; c += 1) {
      const cell = sheet.getCell(4, c);
      const d = dateList[c - startCol];
      cell.value = d ? formatDayMonth(d) : null;
      fitCell(cell, '@');
      if (d && holidayReason.has(d)) cell.note = `放假:${HOLIDAY_REASON_LABEL[holidayReason.get(d)] || '放假'}`;
    }
  };
  writeDates(attendanceStart, attendanceAvgCol - 1, attendanceDates);
  writeDates(performanceStart, performanceAvgCol - 1, performanceDates);
  writeDates(lessonStart, lessonAvgCol - 1, lessonDates);

  // 學生按學號擺入對應嗰行(學號 1 = 第 5 行),咁已刪除 / 轉走嘅學生嗰行會保留做空行,
  // 範本 30 行嘅框架同學號次序都唔會亂。學號唔正常(重複/非正整數)先退返順序排列
  const seatsValid =
    students.every((s) => Number.isInteger(s.seatNo) && s.seatNo >= 1) &&
    new Set(students.map((s) => s.seatNo)).size === students.length;
  const placed = students.map((s, idx) => ({ student: s, slot: seatsValid ? s.seatNo : idx + 1 }));
  const maxSlot = Math.max(templateStudentRows, seatsValid ? Number(maxSeatNo) || 0 : 0, ...placed.map((p) => p.slot));
  const lastRow = headerRows + maxSlot;

  // 超過範本 30 行就向下延伸:範本每 5 行有一條較粗嘅分組線,逐行複製對應位置嘅樣式
  for (let slot = templateStudentRows + 1; slot <= maxSlot; slot += 1) {
    const bandPos = (slot - 1) % 5;
    const srcRow = sheet.getRow(headerRows + 1 + bandPos);
    const dstRow = sheet.getRow(headerRows + slot);
    dstRow.height = srcRow.height;
    srcRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      dstRow.getCell(colNumber).style = { ...cell.style };
    });
  }

  const colLetter = (col) => sheet.getColumn(col).letter;
  // 範本只有一格「大測」:用最近一次大測(小測唔入呢格)
  const majorTests = (tests || []).filter((t) => (t.kind || 'major') === 'major');
  const latestTest = majorTests.length ? majorTests[majorTests.length - 1] : null;
  const bySlot = new Map(placed.map((p) => [p.slot, p.student]));

  for (let slot = 1; slot <= maxSlot; slot += 1) {
    const r = headerRows + slot;
    const student = bySlot.get(slot);
    // 學號欄:有學生就用佢嘅學號;空行(已刪除學生)照樣顯示行號,保持框架完整
    sheet.getCell(r, 1).value = student ? student.seatNo : seatsValid ? slot : null;
    sheet.getCell(r, 2).value = student ? student.name : null;

    const writeScores = (startCol, endCol, dateList, dataMap) => {
      for (let c = startCol; c <= endCol; c += 1) {
        const cell = sheet.getCell(r, c);
        const d = dateList[c - startCol];
        // 豁免嘅學生嗰日寫「豁」(文字唔會計入 AVERAGE),同 WeCom 表格一致
        const exempt = student && d && exemptMap.get(d)?.has(student.id);
        const val = student && d ? dataMap.get(d)?.get(student.id) : undefined;
        cell.value = exempt ? EXEMPT_MARK : val === undefined || val === null ? null : val;
        fitCell(cell, 'General');
      }
    };
    writeScores(attendanceStart, attendanceAvgCol - 1, attendanceDates, attendanceMap);
    writeScores(performanceStart, performanceAvgCol - 1, performanceDates, performanceMap);
    writeScores(lessonStart, lessonAvgCol - 1, lessonDates, lessonScoreMap);

    // 平均分:每行(包括空行)都保留公式,用 IFERROR 包住,冇分嘅行顯示空白而唔係 #DIV/0!,
    // 老師之後喺 Excel 手動補分,平均分都會自動計
    const writeAverage = (avgCol, startCol) => {
      const c = sheet.getCell(r, avgCol);
      c.style = { ...c.style };
      c.value = { formula: `IFERROR(AVERAGE(${colLetter(startCol)}${r}:${colLetter(avgCol - 1)}${r}),"")` };
      c.alignment = { ...(c.alignment || {}), shrinkToFit: true };
    };
    writeAverage(attendanceAvgCol, attendanceStart);
    writeAverage(performanceAvgCol, performanceStart);
    writeAverage(lessonAvgCol, lessonStart);

    const testCell = sheet.getCell(r, testCol);
    testCell.style = { ...testCell.style };
    testCell.value = student && latestTest ? latestTest.scores.get(student.id) ?? null : null;
    testCell.alignment = { ...(testCell.alignment || {}), shrinkToFit: true };
  }

  // 範本以下如果有殘留嘅多餘列,清走
  if (sheet._rows.length > lastRow) sheet._rows.length = lastRow;

  return workbook;
}

module.exports = { parseRosterBuffer, parseRosterWorkbookSheets, buildClassExportWorkbook, exportFileName, setExportHeaders };
