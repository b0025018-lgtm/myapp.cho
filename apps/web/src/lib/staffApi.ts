import type {
  AvailabilityType,
  ParsedConstraints,
  ParseMemoResponse,
  RoleSkill,
  ShiftDto,
  ShiftRequestDto,
} from '@choshux/shared';

const TOKEN_STORAGE_KEY = 'choshux_staff_access_token';

export interface StaffMeResponse {
  staff: {
    staff_id: string;
    store_id: string;
    display_name: string;
    role_skills: RoleSkill[];
    auth_method: 'access_token_stub' | 'otp_session';
  };
  store: {
    store_id: string;
    store_name: string;
    open_time: string;
    close_time: string;
  } | null;
}

export interface UpsertMyRequestItem {
  target_date: string;
  availability_type: AvailabilityType;
  available_start: string | null;
  available_end: string | null;
  raw_memo: string | null;
  parsed_constraints?: ParsedConstraints | null;
  is_submitted?: boolean;
}

export class StaffApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'StaffApiError';
    this.status = status;
  }
}

export function resolveInitialStaffToken(): string | null {
  const params = new URLSearchParams(window.location.search);
  const urlToken = params.get('token')?.trim();
  if (urlToken) {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, urlToken);
    return urlToken;
  }
  const stored = sessionStorage.getItem(TOKEN_STORAGE_KEY)?.trim();
  return stored || null;
}

export function saveStaffToken(token: string): void {
  const trimmed = token.trim();
  if (trimmed) {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
  }
}

export function clearStaffToken(): void {
  sessionStorage.removeItem(TOKEN_STORAGE_KEY);
}

/**
 * URL入力（「https://.../staff/request?token=tok_xxx」）でも生トークン（「tok_xxx」）でも抽出できるようにする
 */
export function extractTokenFromInput(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.includes('token=')) {
      const url = trimmed.startsWith('http')
        ? new URL(trimmed)
        : new URL(trimmed, window.location.origin);
      const tokenParam = url.searchParams.get('token')?.trim();
      if (tokenParam) return tokenParam;
    }
  } catch {
    // URLとして解釈できない場合は文字列をそのままトークンとして扱う
  }
  return trimmed;
}

async function staffFetch<T>(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-Staff-Token': token,
      ...(init.headers ?? {}),
    },
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = {};
  }

  if (!res.ok) {
    const message =
      typeof data.message === 'string' && data.message.trim()
        ? data.message
        : `リクエストに失敗しました (${res.status})`;
    throw new StaffApiError(message, res.status);
  }

  return data as T;
}

export function fetchStaffMe(token: string): Promise<StaffMeResponse> {
  return staffFetch<StaffMeResponse>('/api/me', token);
}

export function fetchMyRequests(
  token: string,
  from: string,
  to: string,
): Promise<{ staff_id: string; requests: ShiftRequestDto[] }> {
  const params = new URLSearchParams({ from, to });
  return staffFetch<{ staff_id: string; requests: ShiftRequestDto[] }>(
    `/api/me/requests?${params.toString()}`,
    token,
  );
}

export function saveMyRequests(
  token: string,
  requests: UpsertMyRequestItem[],
): Promise<{ requests: ShiftRequestDto[] }> {
  return staffFetch<{ requests: ShiftRequestDto[] }>('/api/me/requests', token, {
    method: 'PUT',
    body: JSON.stringify({ requests }),
  });
}

export function parseMyMemo(
  token: string,
  payload: {
    request_id?: string;
    store_id: string;
    staff_id: string;
    target_date: string;
    raw_memo: string;
    availability_type: AvailabilityType;
    available_start: string | null;
    available_end: string | null;
  },
): Promise<ParseMemoResponse> {
  return staffFetch<ParseMemoResponse>('/api/requests/parse-memo', token, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function submitMyRequests(
  token: string,
  dates: string[],
  isSubmitted = true,
): Promise<{ staff_id: string; is_submitted: boolean; updated_count: number }> {
  return staffFetch<{ staff_id: string; is_submitted: boolean; updated_count: number }>(
    '/api/me/requests/submit',
    token,
    {
      method: 'PATCH',
      body: JSON.stringify({ dates, is_submitted: isSubmitted }),
    },
  );
}

export function fetchMyConfirmedShifts(
  token: string,
  from?: string,
  to?: string,
): Promise<{ staff_id: string; display_name: string; shifts: ShiftDto[] }> {
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const query = params.toString();
  return staffFetch<{ staff_id: string; display_name: string; shifts: ShiftDto[] }>(
    query ? `/api/me/shifts?${query}` : '/api/me/shifts',
    token,
  );
}
