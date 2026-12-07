import { createMiddleware } from 'hono/factory';
import type { RoleSkill, StaffRow } from '@choshux/shared';
import type { AppEnv, AuthenticatedStaff } from '../types.js';

/**
 * 認証プロバイダ差し替えポイント（将来的に自作OTP認証モジュールへ置換予定）
 * 現在は staff.access_token を使ったスタブ認証として動作します。
 */
export interface StaffAuthProvider {
  verifyToken(token: string, db: D1Database): Promise<AuthenticatedStaff | null>;
}

const accessTokenStubProvider: StaffAuthProvider = {
  async verifyToken(token: string, db: D1Database): Promise<AuthenticatedStaff | null> {
    const trimmed = token.trim();
    if (!trimmed) return null;

    const row = await db
      .prepare(
        'SELECT staff_id, store_id, display_name, role_skills_json FROM staff WHERE access_token = ? LIMIT 1',
      )
      .bind(trimmed)
      .first<Pick<StaffRow, 'staff_id' | 'store_id' | 'display_name' | 'role_skills_json'>>();

    if (!row) return null;

    return {
      staff_id: row.staff_id,
      store_id: row.store_id,
      display_name: row.display_name,
      role_skills: JSON.parse(row.role_skills_json) as RoleSkill[],
      auth_method: 'access_token_stub',
    };
  },
};

// 将来OTPモジュールに差し替える場合は、この変数または登録関数を置き換えます
let activeStaffAuthProvider: StaffAuthProvider = accessTokenStubProvider;

export function setStaffAuthProvider(provider: StaffAuthProvider): void {
  activeStaffAuthProvider = provider;
}

/**
 * リクエストヘッダまたはクエリからスタッフ用トークンを抽出する
 * 優先順: X-Staff-Token -> Authorization: Bearer <token> -> ?token=<token>
 */
export function extractStaffToken(
  headers: Headers,
  queryToken?: string | null,
): string | null {
  const customHeader = headers.get('X-Staff-Token');
  if (customHeader && customHeader.trim().length > 0) {
    return customHeader.trim();
  }

  const authHeader = headers.get('Authorization');
  if (authHeader) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]) {
      return match[1].trim();
    }
  }

  if (queryToken && queryToken.trim().length > 0) {
    return queryToken.trim();
  }

  return null;
}

/**
 * タイミング攻撃対策つきの文字列一致判定
 */
function timingSafeEqualString(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  if (aBytes.byteLength !== bBytes.byteLength) {
    return false;
  }
  return crypto.subtle.timingSafeEqual(aBytes, bBytes);
}

/**
 * スタッフ認証の検証ヘルパー（条件付き認証チェックにも再利用可能）
 */
export async function authenticateStaff(
  c: {
    req: {
      raw: Request;
      query: (name: string) => string | undefined;
      param: (name: string) => string | undefined;
    };
    env: AppEnv['Bindings'];
  },
): Promise<
  | { ok: true; staff: AuthenticatedStaff }
  | { ok: false; status: 401 | 403; error: string; message: string }
> {
  const token = extractStaffToken(c.req.raw.headers, c.req.query('token'));
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required',
      message: 'スタッフトークンが見つかりません。専用URLまたはX-Staff-Tokenを確認してください。',
    };
  }

  const staff = await activeStaffAuthProvider.verifyToken(token, c.env.DB);
  if (!staff) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid token',
      message: '無効なスタッフトークンです。店舗管理者に専用URLの再発行を依頼してください。',
    };
  }

  const storeIdParam = c.req.param('storeId');
  if (storeIdParam && storeIdParam !== staff.store_id) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden',
      message: '他店舗のデータにはアクセスできません。',
    };
  }

  return { ok: true, staff };
}

/**
 * スタッフ認証ミドルウェア（access_token スタブ）
 * - トークンからスタッフを特定し c.set('authStaff', ...) に格納する
 * - パスパラメータ :storeId が存在する場合は店舗一致も検証する
 */
export const requireStaffAuth = createMiddleware<AppEnv>(async (c, next) => {
  const result = await authenticateStaff(c);
  if (!result.ok) {
    return c.json({ error: result.error, message: result.message }, result.status);
  }

  c.set('authStaff', result.staff);
  await next();
});

/**
 * 管理者（店長）認証の検証ヘルパー（ルート内での条件付きチェックにも再利用可能）
 */
export async function authenticateManager(
  c: {
    req: {
      header: (name: string) => string | undefined;
      param: (name: string) => string | undefined;
    };
    env: AppEnv['Bindings'];
  },
): Promise<
  | { ok: true; manager: NonNullable<AppEnv['Variables']['authManager']> }
  | { ok: false; status: 401 | 503; error: string; message: string }
> {
  const expectedKey = c.env.ADMIN_API_KEY?.trim();

  if (expectedKey) {
    const provided =
      c.req.header('X-Admin-Key')?.trim() ??
      (() => {
        const auth = c.req.header('Authorization');
        const match = auth ? /^Bearer\s+(.+)$/i.exec(auth.trim()) : null;
        return match?.[1]?.trim();
      })();

    if (!provided || !timingSafeEqualString(provided, expectedKey)) {
      return {
        ok: false,
        status: 401,
        error: 'Unauthorized',
        message: '管理者認証に失敗しました。',
      };
    }

    return {
      ok: true,
      manager: {
        manager_id: 'admin_key',
        store_id: c.req.param('storeId') ?? null,
        auth_method: 'admin_api_key',
      },
    };
  }

  if (c.env.ENVIRONMENT === 'production') {
    return {
      ok: false,
      status: 503,
      error: 'Auth not configured',
      message: '本番環境では管理者認証（OTPまたはADMIN_API_KEY）の設定が必要です。',
    };
  }

  return {
    ok: true,
    manager: {
      manager_id: 'dev_manager_stub',
      store_id: c.req.param('storeId') ?? null,
      auth_method: 'dev_stub',
    },
  };
}

/**
 * 管理者（店長）認証ミドルウェアのスタブ
 * - 本番または ADMIN_API_KEY 設定時は X-Admin-Key / Bearer を検証
 * - ローカル開発で ADMIN_API_KEY 未設定時はスタブ管理者として通過（OTP導入時に置換）
 */
export const requireManagerAuth = createMiddleware<AppEnv>(async (c, next) => {
  const result = await authenticateManager(c);
  if (!result.ok) {
    return c.json({ error: result.error, message: result.message }, result.status);
  }

  c.set('authManager', result.manager);
  await next();
});
