import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from '@reduxjs/toolkit/query/react';
import { Mutex } from 'async-mutex';
import type { ApiResponse } from '@notion-pro/shared-types';
import type { RootState } from '../store/store';
import {
  setCredentials,
  clearCredentials,
  selectAccessToken,
  selectCurrentUser,
} from '../store/authSlice';

// Two requests 401-ing close together must not each independently call
// /auth/refresh with the same (not-yet-rotated) refresh cookie — the backend
// treats a second concurrent claim on one refresh token as replay and
// revokes the whole session family. This mutex makes concurrent 401s share
// a single in-flight refresh instead (RTK Query's own documented pattern).
const mutex = new Mutex();

const CSRF_COOKIE_NAME = '__Host-csrf_token';

// A 401 from one of these must never trigger a silent refresh-and-retry: the
// browser can still be holding a *different* user's still-valid refresh
// cookie from a previous session (Redux state is empty after a reload, but
// cookies survive it). Treating a failed login/register/refresh as "my access
// token just expired" would silently adopt that other session instead of
// propagating the real 401.
const AUTH_ENDPOINTS = ['/auth/login', '/auth/register', '/auth/refresh'];

function requestUrl(args: string | FetchArgs): string {
  return typeof args === 'string' ? args : args.url;
}

export function readCsrfToken(): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${CSRF_COOKIE_NAME}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

// fetchBaseQuery always builds a native `Request`, which (unlike a browser's
// own `fetch`) can't resolve a bare relative path — so the same-origin API
// path is resolved against the current origin up front instead.
const rawBaseQuery = fetchBaseQuery({
  baseUrl: `${window.location.origin}/api/v1`,
  credentials: 'include',
  prepareHeaders: (headers, { getState }) => {
    const token = selectAccessToken(getState() as RootState);
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return headers;
  },
});

// Wraps fetchBaseQuery so a 401 triggers exactly one silent refresh attempt
// before the original request is retried once. If the refresh itself fails,
// credentials are cleared and the original 401 propagates (ProtectedRoute,
// added in Task 8, reacts to selectIsAuthenticated going false).
export const baseQueryWithReauth: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  // If a refresh is already in flight (from another request that 401'd
  // first), wait for it before even trying the original request's result.
  await mutex.waitForUnlock();
  let result = await rawBaseQuery(args, api, extraOptions);

  if (result.error?.status === 401 && !AUTH_ENDPOINTS.includes(requestUrl(args))) {
    if (!mutex.isLocked()) {
      const release = await mutex.acquire();
      try {
        const csrfToken = readCsrfToken();
        const refreshResult = await rawBaseQuery(
          {
            url: '/auth/refresh',
            method: 'POST',
            headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : undefined,
          },
          api,
          extraOptions,
        );

        const refreshBody = refreshResult.data as ApiResponse<{ accessToken: string }> | undefined;

        if (refreshBody?.success) {
          // Refresh only returns a new accessToken, not the user — keep
          // whatever user is already in state rather than clobbering it.
          const currentUser = selectCurrentUser(api.getState() as RootState);
          api.dispatch(
            setCredentials({ accessToken: refreshBody.data.accessToken, user: currentUser }),
          );
          result = await rawBaseQuery(args, api, extraOptions);
        } else {
          api.dispatch(clearCredentials());
        }
      } finally {
        release();
      }
    } else {
      // Someone else is already refreshing — wait for them to finish, then
      // retry with whatever token (or lack of one) that left us with,
      // instead of also calling /auth/refresh ourselves.
      await mutex.waitForUnlock();
      result = await rawBaseQuery(args, api, extraOptions);
    }
  }

  return result;
};

export const apiClient = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithReauth,
  endpoints: () => ({}),
});
