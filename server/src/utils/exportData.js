const db = require('../db');

// 收集某個 class_subject 嘅所有資料,組合成 buildClassExportWorkbook 需要嘅格式
async function gatherClassExportData(classSubject) {
  const cls = await db.prepare('SELECT * FROM classes WHERE id = ?').get(classSubject.class_id);
  const subject = await db.prepare('SELECT * FROM subjects WHERE id = ?').get(classSubject.subject_id);
  const studentRows = await db
    .prepare('SELECT * FROM students WHERE class_id = ? AND active = 1 ORDER BY seat_no')
    .all(classSubject.class_id);
  const students = studentRows.map((s) => ({ id: s.id, seatNo: s.seat_no, name: s.name }));
  // 連已刪除(active=0)嘅學生一齊計最大學號,匯出時佢哋嗰行會保留做空行,唔會令框架縮短
  const maxSeatRow = await db
    .prepare('SELECT COALESCE(MAX(seat_no), 0) AS m FROM students WHERE class_id = ?')
    .get(classSubject.class_id);

  const sessionRows = await db
    .prepare(
      `SELECT ls.date AS date, ls.session_type AS session_type, ar.student_id AS student_id, ar.status AS status, ar.score AS score
       FROM attendance_records ar
       JOIN lesson_sessions ls ON ls.id = ar.session_id
       WHERE ls.class_subject_id = ?`
    )
    .all(classSubject.id);
  // 範本每日只有一格出席分,要將日間 / 夜間合併做一格(逐個學生計):
  // 日間點到名(唔係缺席)就用日間;日間缺席或者冇日間記錄,有夜間就用夜間;都冇就用日間(即係缺席 0 分)
  const byStudentDate = new Map();
  for (const r of sessionRows) {
    const key = `${r.date}|${r.student_id}`;
    if (!byStudentDate.has(key)) byStudentDate.set(key, { date: r.date, student_id: r.student_id });
    byStudentDate.get(key)[r.session_type] = r;
  }
  const attendanceRows = Array.from(byStudentDate.values()).map(({ date, student_id, day, night }) => {
    const pick = day && day.status !== 'absent' ? day : night || day;
    return { date, student_id, score: pick.score, status: pick.status };
  });
  // 豁免(病假 / 事假等):匯出嗰日出席、表現、堂課格都寫「豁」,唔當 0 分
  const exemptMap = new Map();
  for (const r of attendanceRows) {
    if (r.status !== 'exempt') continue;
    if (!exemptMap.has(r.date)) exemptMap.set(r.date, new Set());
    exemptMap.get(r.date).add(r.student_id);
  }

  const performanceRows = await db
    .prepare('SELECT date, student_id, score FROM performance_scores WHERE class_subject_id = ?')
    .all(classSubject.id);

  const lessonScoreRows = await db
    .prepare('SELECT date, student_id, score FROM lesson_scores WHERE class_subject_id = ?')
    .all(classSubject.id);

  const uniqueSortedDates = (rows) => Array.from(new Set(rows.map((r) => r.date))).sort();
  const attendanceDates = uniqueSortedDates(attendanceRows);
  const performanceDates = uniqueSortedDates(performanceRows);
  const lessonDates = uniqueSortedDates(lessonScoreRows);

  const dateSet = new Set([...attendanceDates, ...performanceDates, ...lessonDates]);
  const dates = Array.from(dateSet).sort();

  const toMap = (rows) => {
    const map = new Map();
    for (const r of rows) {
      if (!map.has(r.date)) map.set(r.date, new Map());
      map.get(r.date).set(r.student_id, r.score);
    }
    return map;
  };

  const holidays = await db
    .prepare('SELECT date, reason FROM holidays WHERE class_subject_id = ? ORDER BY date')
    .all(classSubject.id);

  const testsRaw = await db.prepare('SELECT * FROM tests WHERE class_subject_id = ? ORDER BY date, id').all(classSubject.id);
  // 所有大測分數一句攞晒,唔再逐個測驗查一次
  const allScores = testsRaw.length
    ? await db
        .prepare('SELECT ts.test_id, ts.student_id, ts.score, ts.untested FROM test_scores ts JOIN tests t ON t.id = ts.test_id WHERE t.class_subject_id = ?')
        .all(classSubject.id)
    : [];
  const tests = testsRaw.map((t) => ({
    id: t.id,
    name: t.name,
    date: t.date,
    kind: t.kind || 'major',
    scores: new Map(allScores.filter((r) => r.test_id === t.id && !r.untested && r.score != null).map((r) => [r.student_id, r.score])),
    untested: allScores.filter((r) => r.test_id === t.id && r.untested).map((r) => r.student_id),
  }));

  return {
    className: cls?.name || '',
    classType: cls?.class_type || 'general',
    subjectName: subject?.name || '',
    homeroomTeacher: classSubject.homeroom_teacher || '',
    students,
    dates,
    attendanceDates,
    performanceDates,
    lessonDates,
    attendanceMap: toMap(attendanceRows),
    performanceMap: toMap(performanceRows),
    lessonScoreMap: toMap(lessonScoreRows),
    exemptMap,
    tests,
    holidays: holidays.map((r) => ({ date: r.date, reason: r.reason || null })),
    maxSeatNo: Number(maxSeatRow?.m) || 0,
  };
}

// 「查看記錄」用嘅 JSON(管理員同老師共用)
async function buildRecordsPayload(classSubject) {
  const data = await gatherClassExportData(classSubject);
  const mapToObj = (map) => {
    const out = {};
    for (const [date, inner] of map.entries()) out[date] = Object.fromEntries(inner.entries());
    return out;
  };
  return {
    className: data.className,
    classType: data.classType,
    subjectName: data.subjectName,
    homeroomTeacher: data.homeroomTeacher,
    students: data.students,
    dates: data.dates,
    attendance: mapToObj(data.attendanceMap),
    performance: mapToObj(data.performanceMap),
    lessonScore: mapToObj(data.lessonScoreMap),
    exempt: Object.fromEntries(Array.from(data.exemptMap, ([d, ids]) => [d, Array.from(ids)])),
    holidays: data.holidays,
    tests: data.tests.map((t) => ({ id: t.id, name: t.name, date: t.date, kind: t.kind, scores: Object.fromEntries(t.scores.entries()), untested: t.untested })),
  };
}

module.exports = { gatherClassExportData, buildRecordsPayload };
