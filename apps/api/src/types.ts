import type { RoleSkill } from '@choshux/shared';

export type Bindings = Env & {
  GEMINI_API_KEY?: string;
  ADMIN_API_KEY?: string;
};

export interface AuthenticatedStaff {
  staff_id: string;
  store_id: string;
  display_name: string;
  role_skills: RoleSkill[];
  auth_method: 'access_token_stub' | 'otp_session';
}

export interface AuthenticatedManager {
  manager_id: string;
  store_id: string | null;
  auth_method: 'dev_stub' | 'admin_api_key' | 'otp_session';
}

export interface Variables {
  authStaff?: AuthenticatedStaff;
  authManager?: AuthenticatedManager;
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: Variables;
};
