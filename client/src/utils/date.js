// 用本地時區計日期(唔好用 toISOString,佢係 UTC,澳門朝早 8 點前會變咗琴日)
export function localDateStr(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

// '2026-12-25' → '25/12(五)'
export function dayMonthWeek(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s));
  if (!m) return String(s);
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return `${Number(m[3])}/${Number(m[2])}(${WEEK[d.getDay()]})`;
}

// '2026-12-25' → '2026年12月25日(五)'
export function fullDateWeek(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s));
  if (!m) return String(s);
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return `${m[1]}年${Number(m[2])}月${Number(m[3])}日(${WEEK[d.getDay()]})`;
}
