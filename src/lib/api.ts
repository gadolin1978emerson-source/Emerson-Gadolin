const TOKEN_STORAGE_KEY = 'kendyweb_session_token';

let inMemoryToken: string | null = null;

export function setStoredToken(token: string | null, rememberMe = true) {
  inMemoryToken = token;
  try {
    if (!token) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      return;
    }
    if (token.startsWith('kw_')) {
      if (rememberMe) {
        localStorage.setItem(TOKEN_STORAGE_KEY, token);
        sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      } else {
        sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
        localStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

export function getStoredToken(): string | null {
  if (inMemoryToken) return inMemoryToken;
  try {
    return sessionStorage.getItem(TOKEN_STORAGE_KEY) || localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit & { tokenOverride?: string } = {}
): Promise<T> {
  const token = options.tokenOverride || getStoredToken();
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text };
  }

  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Erro na requisição (${res.status})`;
    throw new Error(errMsg);
  }

  return data as T;
}

export function formatBRL(cents: number): string {
  const value = (cents || 0) / 100;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value);
}

export function parseCurrencyToCents(input: string): number {
  const cleaned = input.replace(/[^\d,-]/g, '').replace(',', '.');
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function centsToInputString(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

export function formatDateBR(isoDate?: string | null): string {
  if (!isoDate) return '—';
  const clean = isoDate.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function localTodayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function currentMonthISO(): string {
  return new Date().toISOString().slice(0, 7);
}

export function compareAlphabeticalPtBR(a?: string | null, b?: string | null): number {
  return String(a || '').trim().localeCompare(String(b || '').trim(), 'pt-BR', {
    sensitivity: 'base',
    numeric: true,
  });
}

export function sortByNameAlphabetical<T extends { name?: string | null }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => compareAlphabeticalPtBR(a.name, b.name));
}

export function sortCategoriesAlphabetical<
  S extends { name?: string | null },
  T extends { name?: string | null; subcategories?: S[] }
>(items: readonly T[]): T[] {
  return sortByNameAlphabetical(items).map((cat) =>
    cat.subcategories
      ? {
          ...cat,
          subcategories: sortByNameAlphabetical(cat.subcategories),
        }
      : { ...cat }
  );
}

export function upsertCategorySorted<
  S extends { id: number; name?: string | null },
  T extends { id: number; name?: string | null; subcategories?: S[] }
>(items: readonly T[], category: T): T[] {
  const exists = items.some((c) => c.id === category.id);
  const next = exists
    ? items.map((c) => (c.id === category.id ? { ...c, ...category } : c))
    : [...items, category];
  return sortCategoriesAlphabetical(next);
}

export function upsertSubcategorySorted<
  S extends { id: number; name?: string | null },
  T extends { id: number; name?: string | null; subcategories?: S[] }
>(items: readonly T[], categoryId: number, subcategory: S): T[] {
  const next = items.map((cat) => {
    if (cat.id !== categoryId) return cat;
    const currentSubs = cat.subcategories || [];
    const exists = currentSubs.some((s) => s.id === subcategory.id);
    const updatedSubs = exists
      ? currentSubs.map((s) => (s.id === subcategory.id ? { ...s, ...subcategory } : s))
      : [...currentSubs, subcategory];
    return {
      ...cat,
      subcategories: updatedSubs,
    };
  });
  return sortCategoriesAlphabetical(next);
}

export type LaunchDueStatusCode = 'settled' | 'overdue' | 'due_today' | 'due_soon' | 'upcoming';

export interface LaunchDueStatusResult {
  code: LaunchDueStatusCode;
  label: string;
  daysDiff: number;
}

export function classifyLaunchDueStatus(input: {
  isSettled?: boolean;
  dueDate?: string | null;
  today?: string | null;
}): LaunchDueStatusResult {
  if (input.isSettled) {
    return {
      code: 'settled',
      label: 'Liquidado',
      daysDiff: 0,
    };
  }

  const refToday =
    input.today && /^\d{4}-\d{2}-\d{2}$/.test(input.today) ? input.today : localTodayISO();
  const dueIso = /^\d{4}-\d{2}-\d{2}/.test(String(input.dueDate || ''))
    ? String(input.dueDate).slice(0, 10)
    : refToday;

  const [ry, rm, rd] = refToday.split('-').map(Number);
  const [dy, dm, dd] = dueIso.split('-').map(Number);
  const daysDiff = Math.round((Date.UTC(dy, dm - 1, dd) - Date.UTC(ry, rm - 1, rd)) / 86400000);

  if (daysDiff < 0) {
    const overdueDays = Math.abs(daysDiff);
    return {
      code: 'overdue',
      label: `Vencido há ${overdueDays} ${overdueDays === 1 ? 'dia' : 'dias'}`,
      daysDiff,
    };
  }

  if (daysDiff === 0) {
    return {
      code: 'due_today',
      label: 'Vence hoje',
      daysDiff: 0,
    };
  }

  if (daysDiff <= 5) {
    return {
      code: 'due_soon',
      label: `A vencer em ${daysDiff} ${daysDiff === 1 ? 'dia' : 'dias'}`,
      daysDiff,
    };
  }

  return {
    code: 'upcoming',
    label: 'A vencer',
    daysDiff,
  };
}

export function isDateWithinPeriod(
  isoDate: string | null | undefined,
  startDate?: string,
  endDate?: string
): boolean {
  const cleanStart = (startDate || '').trim().slice(0, 10);
  const cleanEnd = (endDate || '').trim().slice(0, 10);
  if (!cleanStart && !cleanEnd) return true;
  const cleanTarget = String(isoDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanTarget)) return false;
  if (cleanStart && cleanTarget < cleanStart) return false;
  if (cleanEnd && cleanTarget > cleanEnd) return false;
  return true;
}



