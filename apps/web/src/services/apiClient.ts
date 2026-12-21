import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from '@reduxjs/toolkit/query/react';
import type { ApiResponse } from '@notion-pro/shared-types';
import type { RootState } from '../store/store';
import { setCredentials, clearCredentials, selectAccessToken, selectCurrentUser } from '../store/authSlice';

const CSRF_COOKIE_NAME = '__Host-csrf_token';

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
export const baseQueryWithReauth: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (
  args,
  api,
  extraOptions,
) => {
  let result = await rawBaseQuery(args, api, extraOptions);

  if (result.error?.status === 401) {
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
      // Refresh only returns a new accessToken, not the user — keep whatever
      // user is already in state rather than clobbering it.
      const currentUser = selectCurrentUser(api.getState() as RootState);
      api.dispatch(setCredentials({ accessToken: refreshBody.data.accessToken, user: currentUser }));
      result = await rawBaseQuery(args, api, extraOptions);
    } else {
      api.dispatch(clearCredentials());
    }
  }

  return result;
};

export const apiClient = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithReauth,
  endpoints: () => ({}),
});
