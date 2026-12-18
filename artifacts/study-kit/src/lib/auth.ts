const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
const SESSION_KEY = 'flexus-auth-session';

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  age?: number;
  grade?: string;
};

type AuthSession = {
  access_token: string;
  refresh_token: string;
  user: {
    id: string;
    email?: string;
    user_metadata?: { full_name?: string; age?: number; grade?: string };
  };
};

function ensureConfigured() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error('Authentication is not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel.');
  }
}

function toUser(user: AuthSession['user']): AuthUser {
  return {
    id: user.id,
    email: user.email || '',
    name: user.user_metadata?.full_name?.trim() || user.email?.split('@')[0] || 'Student',
    age: typeof user.user_metadata?.age === 'number' ? user.user_metadata.age : undefined,
    grade: typeof user.user_metadata?.grade === 'string' ? user.user_metadata.grade : undefined,
  };
}

function emitAuthState(event: 'TOKEN_REFRESHED' | 'SIGNED_OUT') {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('flexus-auth-state-change', { detail: { event } }));
  }
}

function saveSession(session: AuthSession) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return toUser(session.user);
}

function readSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function getJwtIssuedAt(token: string) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.iat === 'number' ? payload.iat * 1000 : null;
  } catch {
    return null;
  }
}

async function waitForClockSkew(token?: string) {
  if (!token) return;
  const issuedAt = getJwtIssuedAt(token);
  if (issuedAt === null) return;
  const futureBy = issuedAt - Date.now();
  if (futureBy > 0 && futureBy <= 60_000) {
    await new Promise<void>((resolve) => window.setTimeout(resolve, Math.min(1000, futureBy)));
  }
}

async function request<T>(path: string, init: RequestInit = {}, accessToken?: string): Promise<T> {
  ensureConfigured();
  await waitForClockSkew(accessToken);
  const response = await fetch(`${SUPABASE_URL}${path}`, {
    ...init,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(init.headers || {}),
    },
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data?.msg || data?.message || data?.error_description || data?.error || 'Authentication request failed.';
    throw new Error(message);
  }
  return data as T;
}

let refreshAccessTokenPromise: Promise<string | null> | null = null;

export async function refreshAccessToken(): Promise<string | null> {
  if (refreshAccessTokenPromise) return refreshAccessTokenPromise;
  const session = readSession();
  if (!session?.refresh_token) return null;

  refreshAccessTokenPromise = (async () => {
    const user = await refreshSession(session);
    return user ? getAccessToken() : null;
  })();

  try {
    return await refreshAccessTokenPromise;
  } finally {
    refreshAccessTokenPromise = null;
  }
}

/**
 * Makes an authenticated Supabase REST/Storage request. If the access token
 * has expired, refresh it once and replay the original request once.
 */
export async function authenticatedFetch(input: string, init: RequestInit = {}): Promise<Response> {
  ensureConfigured();
  let token = getAccessToken();
  if (!token) {
    await redirectToLogin();
    throw new Error('Your session expired. Please log in again.');
  }

  const send = (accessToken: string) => fetch(input, {
    ...init,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      ...(init.headers || {}),
      Authorization: `Bearer ${accessToken}`,
    },
  });

  let response = await send(token);
  const isAuthFailure = async (candidate: Response) => {
    if (candidate.status === 401) return true;
    const body = await candidate.clone().text().catch(() => '');
    return /jwt expired|token expired|invalid jwt/i.test(body);
  };

  if (!response.ok && await isAuthFailure(response)) {
    token = await refreshAccessToken() || '';
    if (!token) {
      await redirectToLogin();
      throw new Error('Your session expired. Please log in again.');
    }
    response = await send(token);
    if (!response.ok && await isAuthFailure(response)) {
      await redirectToLogin();
      throw new Error('Your session expired. Please log in again.');
    }
  }
  return response;
}

export async function redirectToLogin() {
  await signOut();
  window.location.assign('/auth');
}

async function refreshSession(session: AuthSession): Promise<AuthUser | null> {
  if (!session.refresh_token) return null;
  try {
    const next = await request<AuthSession>('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      body: JSON.stringify({ refresh_token: session.refresh_token }),
    });
    const user = saveSession(next);
    emitAuthState('TOKEN_REFRESHED');
    return user;
  } catch {
    localStorage.removeItem(SESSION_KEY);
    return null;
  }
}

export async function signUp(name: string, email: string, password: string, age: number, grade: string): Promise<AuthUser | null> {
  const session = await request<AuthSession>('/auth/v1/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password, data: { full_name: name, age, grade } }),
  });

  if (!session.access_token) return null;
  return saveSession(session);
}

export async function requestPasswordReset(email: string, redirectTo: string): Promise<void> {
  await request('/auth/v1/recover?redirect_to=' + encodeURIComponent(redirectTo), {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export async function updatePassword(password: string, accessToken: string): Promise<void> {
  await request('/auth/v1/user', {
    method: 'PUT',
    body: JSON.stringify({ password }),
  }, accessToken);
}

export async function signIn(email: string, password: string): Promise<AuthUser> {
  const session = await request<AuthSession>('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  return saveSession(session);
}

export async function updateProfile(age: number, grade: string): Promise<AuthUser> {
  const session = readSession();
  if (!session?.access_token) throw new Error('Your session expired. Please log in again.');

  let updatedUser: AuthSession['user'];
  try {
    updatedUser = await request<AuthSession['user']>('/auth/v1/user', {
      method: 'PUT',
      body: JSON.stringify({ data: { age, grade } }),
    }, session.access_token);
  } catch (error) {
    const refreshedToken = await refreshAccessToken();
    if (!refreshedToken) throw error;
    updatedUser = await request<AuthSession['user']>('/auth/v1/user', {
      method: 'PUT',
      body: JSON.stringify({ data: { age, grade } }),
    }, refreshedToken);
  }

  const current = readSession();
  if (!current) throw new Error('Your session expired. Please log in again.');
  const updatedSession = { ...current, user: updatedUser };
  localStorage.setItem(SESSION_KEY, JSON.stringify(updatedSession));
  return toUser(updatedUser);
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const session = readSession();
  if (!session) return null;

  try {
    const user = await request<AuthSession['user']>('/auth/v1/user', {}, session.access_token);
    const nextUser = toUser(user);
    const current = readSession();
    if (current) localStorage.setItem(SESSION_KEY, JSON.stringify({ ...current, user }));
    return nextUser;
  } catch {
    return refreshSession(session);
  }
}

export async function signOut() {
  const session = readSession();
  if (session?.access_token) {
    try {
      await request('/auth/v1/logout', { method: 'POST' }, session.access_token);
    } catch {
      // Clear the local session even if the remote logout request fails.
    }
  }
  localStorage.removeItem(SESSION_KEY);
  emitAuthState('SIGNED_OUT');
}

export function getStoredUser(): AuthUser | null {
  const session = readSession();
  return session ? toUser(session.user) : null;
}

export function getAccessToken(): string | null {
  return readSession()?.access_token || null;
}

export function getSupabaseUploadConfig() {
  ensureConfigured();
  return { url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY };
}


let authMaintenanceStarted = false;

/**
 * Start one app-wide session maintainer. It refreshes on a 30-minute cadence
 * and checks again when a suspended tab becomes visible.
 */
export function startAuthSessionMaintenance() {
  if (authMaintenanceStarted || typeof window === 'undefined') return;
  authMaintenanceStarted = true;

  const onAuthStateChange = (event: Event) => {
    const authEvent = (event as CustomEvent<{ event?: string }>).detail?.event;
    if (authEvent === 'TOKEN_REFRESHED') {
      console.log('Token refreshed successfully');
    } else if (authEvent === 'SIGNED_OUT' && window.location.pathname !== '/auth') {
      window.location.assign('/auth');
    }
  };
  window.addEventListener('flexus-auth-state-change', onAuthStateChange);

  const refreshIfExpiring = async (force = false) => {
    const session = readSession();
    if (!session?.refresh_token) return;
    let expiresSoon = force;
    try {
      const payload = JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      expiresSoon = expiresSoon || (typeof payload.exp === 'number' && payload.exp * 1000 - Date.now() <= 10 * 60 * 1000);
    } catch {
      expiresSoon = true;
    }
    if (!expiresSoon) return;
    const token = await refreshAccessToken();
    if (!token) console.error('Session refresh failed: no valid session was returned.');
  };

  window.setInterval(() => {
    void refreshIfExpiring(true).catch((error) => console.error('Session refresh failed:', error));
  }, 30 * 60 * 1000);

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      void refreshIfExpiring().catch((error) => console.error('Session refresh failed:', error));
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('focus', onVisibilityChange);
}
