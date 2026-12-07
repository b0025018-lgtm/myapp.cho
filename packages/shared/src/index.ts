export type WeekdayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export type RoleSkill =
  | 'leader'
  | 'kitchen'
  | 'hall'
  | 'drink'
  | 'register'
  | 'open_prep'
  | 'close_work';

export interface RequiredSlot {
  start_time: string; // HH:MM
  end_time: string;   // HH:MM
  label: string;      // e.g. "ランチ・仕込み"
  required_count: number;
  required_skills: Partial<Record<RoleSkill, number>>;
}

export type RequiredSlotsByDay = Record<WeekdayKey, RequiredSlot[]>;

// -----------------------------------------------------------------------------
// D1 Raw Table Rows
// -----------------------------------------------------------------------------
export interface StoreRow {
  store_id: string;
  store_name: string;
  open_time: string;
  close_time: string;
  required_slots_json: string;
  created_at?: string;
  updated_at?: string;
}

export interface StaffRow {
  staff_id: string;
  store_id: string;
  display_name: string;
  access_token: string;
  role_skills_json: string;
  hourly_wage: number;
  max_hours_per_week: number;
  is_dependent: number; // 0 | 1 in SQLite
  created_at?: string;
  updated_at?: string;
}

export type AvailabilityType = 'available' | 'partial' | 'unavailable';

export interface ParsedConstraints {
  earliest_start?: string | null;
  latest_end?: string | null;
  preferred_role?: RoleSkill | null;
  max_hours_note?: number | null;
  is_tentative?: boolean;
  notes?: string;
}

export interface ShiftRequestRow {
  request_id: string;
  store_id: string;
  staff_id: string;
  target_date: string; // YYYY-MM-DD
  availability_type: AvailabilityType;
  available_start: string | null;
  available_end: string | null;
  raw_memo: string | null;
  parsed_constraints_json: string | null;
  is_submitted: number; // 0 | 1
  created_at?: string;
  updated_at?: string;
}

export interface ComplianceWarning {
  code:
    | 'BREAK_SHORTAGE'
    | 'WEEKLY_HOURS_EXCEEDED'
    | 'DEPENDENT_LIMIT_RISK'
    | 'CONSECUTIVE_DAYS'
    | 'SKILL_MISMATCH'
    | 'UNDERSTAFFED';
  severity: 'info' | 'warning' | 'error';
  message: string;
}

export interface ShiftRow {
  shift_id: string;
  store_id: string;
  staff_id: string;
  shift_date: string; // YYYY-MM-DD
  start_time: string; // HH:MM
  end_time: string;   // HH:MM
  break_minutes: number;
  assigned_role: string;
  ai_reasoning: string | null;
  compliance_warnings_json: string;
  is_confirmed: number; // 0 | 1
  created_at?: string;
  updated_at?: string;
}

// -----------------------------------------------------------------------------
// API DTOs
// -----------------------------------------------------------------------------
export interface StoreDto {
  store_id: string;
  store_name: string;
  open_time: string;
  close_time: string;
  required_slots: RequiredSlotsByDay;
  created_at?: string;
  updated_at?: string;
}

export interface StaffDto {
  staff_id: string;
  store_id: string;
  display_name: string;
  role_skills: RoleSkill[];
  hourly_wage: number;
  max_hours_per_week: number;
  is_dependent: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface ShiftRequestDto {
  request_id: string;
  store_id: string;
  staff_id: string;
  target_date: string;
  availability_type: AvailabilityType;
  available_start: string | null;
  available_end: string | null;
  raw_memo: string | null;
  parsed_constraints: ParsedConstraints | null;
  is_submitted: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface ShiftDto {
  shift_id: string;
  store_id: string;
  staff_id: string;
  shift_date: string;
  start_time: string;
  end_time: string;
  break_minutes: number;
  assigned_role: string;
  ai_reasoning: string | null;
  compliance_warnings: ComplianceWarning[];
  is_confirmed: boolean;
  created_at?: string;
  updated_at?: string;
}

// -----------------------------------------------------------------------------
// AI Anonymized Payloads (実名・時給・トークンを含めない)
// -----------------------------------------------------------------------------
export interface AnonymizedStaffForAi {
  staff_id: string;
  role_skills: RoleSkill[];
  max_hours_per_week: number;
  is_dependent: boolean;
}

export interface AnonymizedShiftRequestForAi {
  staff_id: string;
  target_date: string;
  availability_type: AvailabilityType;
  available_start: string | null;
  available_end: string | null;
  raw_memo: string | null;
  parsed_constraints: ParsedConstraints | null;
}

export interface AnonymizedSchedulingContext {
  store: {
    store_id: string;
    open_time: string;
    close_time: string;
    required_slots: RequiredSlotsByDay;
  };
  staff: AnonymizedStaffForAi[];
  requests: AnonymizedShiftRequestForAi[];
}

// -----------------------------------------------------------------------------
// AI / Labor Compliance DTOs
// -----------------------------------------------------------------------------
export interface ShiftCoverageWarning {
  date: string;
  slot_label: string;
  start_time: string;
  end_time: string;
  required_count: number;
  assigned_count: number;
  missing_skills: Partial<Record<RoleSkill, number>>;
  message: string;
}

export interface StaffWeeklySummary {
  staff_id: string;
  display_name: string;
  total_work_minutes: number;
  total_work_hours: number;
  max_hours_per_week: number;
  is_dependent: boolean;
  shift_count: number;
  max_consecutive_days: number;
  warnings: ComplianceWarning[];
}

export interface ParseMemoResponse {
  request_id?: string;
  skipped: boolean;
  reason?: 'EMPTY_MEMO';
  parsed_constraints: ParsedConstraints | null;
}

export interface GenerateShiftsResponse {
  store_id: string;
  from: string;
  to: string;
  chunks_processed: number;
  saved: boolean;
  shifts: Array<ShiftDto & { display_name?: string }>;
  coverage_warnings: ShiftCoverageWarning[];
  staff_summaries: StaffWeeklySummary[];
  summary_notes: string;
}

export interface SubstituteCandidateDto {
  staff_id: string;
  display_name: string;
  role_skills: RoleSkill[];
  availability_status: 'available' | 'partial' | 'unknown';
  available_start: string | null;
  available_end: string | null;
  current_weekly_hours: number;
  max_hours_per_week: number;
  is_dependent: boolean;
  consecutive_days_if_assigned: number;
  warnings: ComplianceWarning[];
  priority: number;
  recommendation_reason: string;
  individual_message: string;
}

export interface FindSubstituteResponse {
  store_id: string;
  target_slot: {
    shift_id?: string;
    shift_date: string;
    start_time: string;
    end_time: string;
    break_minutes: number;
    assigned_role: string;
  };
  candidates: SubstituteCandidateDto[];
  group_message: string;
}
