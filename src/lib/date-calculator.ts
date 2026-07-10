// 日期计算逻辑使用本地日历日，而非 Date.parse 的 UTC 语义，避免时区导致日期偏移。

const DAY_MS = 24 * 60 * 60 * 1000;

/** 将 YYYY-MM-DD 转为本地零点；非法日历日期返回 null。 */
export function parseLocalDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  date.setHours(0, 0, 0, 0);
  return date;
}

/** 格式化为 input[type=date] 所需的本地 YYYY-MM-DD。 */
export function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** 两个日历日的相差天数，可为负数。 */
export function differenceInCalendarDays(start: Date, end: Date): number {
  const startUtc = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const endUtc = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.round((endUtc - startUtc) / DAY_MS);
}

/** 在本地日历上加减天数，跨夏令时日期也正确。 */
export function addCalendarDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + Math.trunc(days));
  return next;
}

/** 计算两个日期之间的工作日数，包含起止日，周末不计入。 */
export function countWeekdaysInclusive(start: Date, end: Date): number {
  if (start.getTime() === end.getTime()) return start.getDay() % 6 === 0 ? 0 : 1;
  const direction = start < end ? 1 : -1;
  let cursor = new Date(start);
  let count = 0;
  while (true) {
    if (cursor.getDay() !== 0 && cursor.getDay() !== 6) count += direction;
    if (cursor.getTime() === end.getTime()) break;
    cursor = addCalendarDays(cursor, direction);
  }
  return count;
}

/** 根据生日与参考日期计算周岁；闰年生日在非闰年以 2 月 28 日为界。 */
export function calculateAge(birthday: Date, reference: Date): number | null {
  if (birthday > reference) return null;
  let age = reference.getFullYear() - birthday.getFullYear();
  const birthdayMonth = birthday.getMonth();
  const birthdayDay = birthday.getDate();
  const isLeapDay = birthdayMonth === 1 && birthdayDay === 29;
  const anniversaryDay = isLeapDay && !isLeapYear(reference.getFullYear()) ? 28 : birthdayDay;
  if (
    reference.getMonth() < birthdayMonth ||
    (reference.getMonth() === birthdayMonth && reference.getDate() < anniversaryDay)
  ) {
    age -= 1;
  }
  return age;
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}
