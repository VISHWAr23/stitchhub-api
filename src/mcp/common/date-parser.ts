import * as chrono from 'chrono-node';

export interface DateRange {
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
}

/**
 * Format Date to YYYY-MM-DD
 */
export function formatDate(d: Date): string {
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Parse a date expression into a normalized ISO YYYY-MM-DD string.
 * Supports: 'today', 'yesterday', 'tomorrow', '2026-09-18', or natural language like 'last Monday'.
 */
export function parseDateExpression(expr?: string | null): string {
  if (!expr || expr.trim() === '') {
    return formatDate(new Date());
  }

  const clean = expr.trim().toLowerCase();

  const now = new Date();

  // English & Tamil / Tanglish today
  if (['today', 'இன்று', 'இன்னைக்கு', 'innaiku', 'innikku', 'inniku', 'indru'].includes(clean)) {
    return formatDate(now);
  }

  // English & Tamil / Tanglish yesterday
  if (['yesterday', 'நேற்று', 'நேத்து', 'nethu', 'naethu', 'netru'].includes(clean)) {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() - 1);
    return formatDate(d);
  }

  // English & Tamil / Tanglish tomorrow
  if (['tomorrow', 'நாளை', 'நாளைக்கு', 'naalaiku', 'naalaikku', 'naalai'].includes(clean)) {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() + 1);
    return formatDate(d);
  }


  // Check if standard YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.test(clean);
  if (isoMatch) {
    return clean;
  }

  // Use chrono-node for natural expressions like 'last Friday' or '3 days ago'
  const parsed = chrono.parseDate(expr, now);
  if (parsed) {
    return formatDate(parsed);
  }

  // If standard Date parse works
  const standardDate = new Date(expr);
  if (!isNaN(standardDate.getTime())) {
    return formatDate(standardDate);
  }

  // Default fallback to today
  return formatDate(now);
}

/**
 * Parse a date range expression into { startDate, endDate } formatted as YYYY-MM-DD.
 * Handles: 'today', 'yesterday', 'this week', 'last week', 'this month', 'last month',
 * 'past 7 days', 'past 30 days', 'this year', 'last year'.
 */
export function parseDateRangeExpression(rangeExpr?: string | null, fallbackStart?: string, fallbackEnd?: string): DateRange {
  const now = new Date();

  if (!rangeExpr || rangeExpr.trim() === '') {
    if (fallbackStart || fallbackEnd) {
      return {
        startDate: fallbackStart ? parseDateExpression(fallbackStart) : formatDate(new Date(now.getFullYear(), now.getMonth(), 1)),
        endDate: fallbackEnd ? parseDateExpression(fallbackEnd) : formatDate(now),
      };
    }
    // Default to current month
    const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    return {
      startDate: formatDate(startOfMonth),
      endDate: formatDate(now),
    };
  }

  const clean = rangeExpr.trim().toLowerCase();

  if (['today', 'இன்று', 'இன்னைக்கு', 'innaiku', 'innikku', 'inniku', 'indru'].includes(clean)) {
    const today = formatDate(now);
    return { startDate: today, endDate: today };
  }

  if (['yesterday', 'நேற்று', 'நேத்து', 'nethu', 'naethu', 'netru'].includes(clean)) {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() - 1);
    const yest = formatDate(d);
    return { startDate: yest, endDate: yest };
  }

  if (['this week', 'இந்த வாரம்', 'indha vaaram', 'indhavaaram'].includes(clean)) {
    // Current week Monday to Sunday
    const d = new Date(now);
    const day = d.getUTCDay();
    const diffToMonday = (day === 0 ? -6 : 1) - day;
    const monday = new Date(d);
    monday.setUTCDate(d.getUTCDate() + diffToMonday);
    return {
      startDate: formatDate(monday),
      endDate: formatDate(now),
    };
  }

  if (['last week', 'போன வாரம்', 'pona vaaram', 'ponavaaram'].includes(clean)) {
    const d = new Date(now);
    const day = d.getUTCDay();
    const diffToMonday = (day === 0 ? -6 : 1) - day - 7;
    const monday = new Date(d);
    monday.setUTCDate(d.getUTCDate() + diffToMonday);
    const sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);
    return {
      startDate: formatDate(monday),
      endDate: formatDate(sunday),
    };
  }

  if (['this month', 'இந்த மாதம்', 'இந்த மாசம்', 'indha maasam', 'indhamaasam'].includes(clean)) {
    const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const endOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
    return {
      startDate: formatDate(startOfMonth),
      endDate: formatDate(endOfMonth),
    };
  }

  if (['last month', 'போன மாதம்', 'போன மாசம்', 'pona maasam', 'ponamaasam'].includes(clean)) {
    const startOfLastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const endOfLastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    return {
      startDate: formatDate(startOfLastMonth),
      endDate: formatDate(endOfLastMonth),
    };
  }


  if (clean === 'past 7 days' || clean === 'last 7 days') {
    const start = new Date(now);
    start.setUTCDate(start.getUTCDate() - 7);
    return {
      startDate: formatDate(start),
      endDate: formatDate(now),
    };
  }

  if (clean === 'past 30 days' || clean === 'last 30 days') {
    const start = new Date(now);
    start.setUTCDate(start.getUTCDate() - 30);
    return {
      startDate: formatDate(start),
      endDate: formatDate(now),
    };
  }

  if (clean === 'this year') {
    const startOfYear = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
    const endOfYear = new Date(Date.UTC(now.getUTCFullYear(), 11, 31));
    return {
      startDate: formatDate(startOfYear),
      endDate: formatDate(endOfYear),
    };
  }

  if (clean === 'last year') {
    const startOfLastYear = new Date(Date.UTC(now.getUTCFullYear() - 1, 0, 1));
    const endOfLastYear = new Date(Date.UTC(now.getUTCFullYear() - 1, 11, 31));
    return {
      startDate: formatDate(startOfLastYear),
      endDate: formatDate(endOfLastYear),
    };
  }

  // Check if month format YYYY-MM was given
  const monthMatch = clean.match(/^(\d{4})-(\d{2})$/);
  if (monthMatch) {
    const year = parseInt(monthMatch[1], 10);
    const month = parseInt(monthMatch[2], 10);
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 0));
    return {
      startDate: formatDate(start),
      endDate: formatDate(end),
    };
  }

  // Fallback if user passed a single date
  const singleDate = parseDateExpression(rangeExpr);
  return {
    startDate: singleDate,
    endDate: singleDate,
  };
}
