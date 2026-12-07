import type {
  FindSubstituteResponse,
  GenerateShiftsResponse,
  RequiredSlotsByDay,
  RoleSkill,
  ShiftDto,
  ShiftRequestDto,
  StaffDto,
  StoreDto,
} from '@choshux/shared';

const ADMIN_KEY_STORAGE = 'choshux_manager_admin_key';

export type StaffWithTokenDto = StaffDto & { access_token?: string };
export type ShiftWithNameDto = ShiftDto & { display_name?: string };

export class ManagerApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ManagerApiError';
    this.status = status;
  }
}

export function getStoredAdminKey(): string {
  return sessionStorage.getItem(ADMIN_KEY_STORAGE)?.trim() ?? '';
}

export function saveAdminKey(key: string): void {
  const trimmed = key.trim();
  if (trimmed) {
    sessionStorage.setItem(ADMIN_KEY_STORAGE, trimmed);
  } else {
    sessionStorage.removeItem(ADMIN_KEY_STORAGE);
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // フォールバックへ
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

async function managerFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const adminKey = getStoredAdminKey();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (adminKey) {
    headers['X-Admin-Key'] = adminKey;
  }

  const res = await fetch(path, { ...init, headers });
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
        : `APIエラー (${res.status})`;
    throw new ManagerApiError(message, res.status);
  }

  return data as T;
}

export function fetchStore(storeId: string): Promise<StoreDto> {
  return managerFetch<StoreDto>(`/api/stores/${encodeURIComponent(storeId)}`);
}

export function updateStore(
  storeId: string,
  payload: {
    store_name?: string;
    open_time?: string;
    close_time?: string;
    required_slots?: RequiredSlotsByDay;
  },
): Promise<StoreDto> {
  return managerFetch<StoreDto>(`/api/stores/${encodeURIComponent(storeId)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function fetchStoreStaff(
  storeId: string,
  includeTokens = false,
): Promise<{ staff: StaffWithTokenDto[] }> {
  const q = includeTokens ? '?include_tokens=true' : '';
  return managerFetch<{ staff: StaffWithTokenDto[] }>(
    `/api/stores/${encodeURIComponent(storeId)}/staff${q}`,
  );
}

export function createStaff(
  storeId: string,
  payload: {
    display_name: string;
    role_skills: RoleSkill[];
    hourly_wage: number;
    max_hours_per_week: number;
    is_dependent: boolean;
  },
): Promise<StaffWithTokenDto> {
  return managerFetch<StaffWithTokenDto>(`/api/stores/${encodeURIComponent(storeId)}/staff`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateStaff(
  storeId: string,
  staffId: string,
  payload: {
    display_name?: string;
    role_skills?: RoleSkill[];
    hourly_wage?: number;
    max_hours_per_week?: number;
    is_dependent?: boolean;
  },
): Promise<StaffWithTokenDto> {
  return managerFetch<StaffWithTokenDto>(
    `/api/stores/${encodeURIComponent(storeId)}/staff/${encodeURIComponent(staffId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
  );
}

export function rotateStaffToken(
  storeId: string,
  staffId: string,
): Promise<{ staff_id: string; access_token: string }> {
  return managerFetch<{ staff_id: string; access_token: string }>(
    `/api/stores/${encodeURIComponent(storeId)}/staff/${encodeURIComponent(staffId)}/rotate-token`,
    { method: 'POST' },
  );
}

export function deleteStaff(
  storeId: string,
  staffId: string,
): Promise<{ deleted: boolean; staff_id: string }> {
  return managerFetch<{ deleted: boolean; staff_id: string }>(
    `/api/stores/${encodeURIComponent(storeId)}/staff/${encodeURIComponent(staffId)}`,
    { method: 'DELETE' },
  );
}

export function fetchStoreRequests(
  storeId: string,
  from?: string,
  to?: string,
): Promise<{ requests: ShiftRequestDto[] }> {
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const query = params.toString();
  return managerFetch<{ requests: ShiftRequestDto[] }>(
    `/api/stores/${encodeURIComponent(storeId)}/requests${query ? `?${query}` : ''}`,
  );
}

export function fetchStoreShifts(
  storeId: string,
  paramsObj: { from?: string; to?: string; is_confirmed?: boolean } = {},
): Promise<{ shifts: ShiftWithNameDto[] }> {
  const params = new URLSearchParams();
  if (paramsObj.from) params.set('from', paramsObj.from);
  if (paramsObj.to) params.set('to', paramsObj.to);
  if (paramsObj.is_confirmed !== undefined) {
    params.set('is_confirmed', String(paramsObj.is_confirmed));
  }
  const query = params.toString();
  return managerFetch<{ shifts: ShiftWithNameDto[] }>(
    `/api/stores/${encodeURIComponent(storeId)}/shifts${query ? `?${query}` : ''}`,
  );
}

export function createShift(
  storeId: string,
  payload: {
    staff_id: string;
    shift_date: string;
    start_time: string;
    end_time: string;
    break_minutes?: number;
    assigned_role: string;
    ai_reasoning?: string | null;
    is_confirmed?: boolean;
  },
): Promise<ShiftWithNameDto> {
  return managerFetch<ShiftWithNameDto>(`/api/stores/${encodeURIComponent(storeId)}/shifts`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateShift(
  storeId: string,
  shiftId: string,
  payload: {
    staff_id?: string;
    shift_date?: string;
    start_time?: string;
    end_time?: string;
    break_minutes?: number;
    assigned_role?: string;
    ai_reasoning?: string | null;
    is_confirmed?: boolean;
  },
): Promise<ShiftWithNameDto> {
  return managerFetch<ShiftWithNameDto>(
    `/api/stores/${encodeURIComponent(storeId)}/shifts/${encodeURIComponent(shiftId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export function confirmSingleShift(
  storeId: string,
  shiftId: string,
  isConfirmed: boolean,
): Promise<{ shift_id: string; is_confirmed: boolean }> {
  return managerFetch<{ shift_id: string; is_confirmed: boolean }>(
    `/api/stores/${encodeURIComponent(storeId)}/shifts/${encodeURIComponent(shiftId)}/confirm`,
    {
      method: 'PATCH',
      body: JSON.stringify({ is_confirmed: isConfirmed }),
    },
  );
}

export function confirmShiftsBulk(
  storeId: string,
  payload: { from?: string; to?: string; shift_ids?: string[]; is_confirmed: boolean },
): Promise<{ store_id: string; is_confirmed: boolean; updated_count: number }> {
  return managerFetch<{ store_id: string; is_confirmed: boolean; updated_count: number }>(
    `/api/stores/${encodeURIComponent(storeId)}/shifts/confirm`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export function deleteShift(
  storeId: string,
  shiftId: string,
): Promise<{ deleted: boolean; shift_id: string }> {
  return managerFetch<{ deleted: boolean; shift_id: string }>(
    `/api/stores/${encodeURIComponent(storeId)}/shifts/${encodeURIComponent(shiftId)}`,
    { method: 'DELETE' },
  );
}

export function generateAiShifts(payload: {
  store_id: string;
  from: string;
  to: string;
  save?: boolean;
}): Promise<GenerateShiftsResponse> {
  return managerFetch<GenerateShiftsResponse>('/api/shifts/generate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function findAiSubstitutes(payload: {
  store_id: string;
  shift_id?: string;
  shift_date?: string;
  start_time?: string;
  end_time?: string;
  assigned_role?: string;
  exclude_staff_id?: string;
  reason?: string;
}): Promise<FindSubstituteResponse> {
  return managerFetch<FindSubstituteResponse>('/api/shifts/find-substitute', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
