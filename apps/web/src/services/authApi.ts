import type { ApiResponse } from '@notion-pro/shared-types';
import { apiClient, readCsrfToken } from './apiClient';
import type { RootState } from '../store/store';
import {
  setCredentials,
  clearCredentials,
  selectAccessToken,
  type UserDTO,
} from '../store/authSlice';

interface RegisterRequest {
  name: string;
  email: string;
  password: string;
}

interface LoginRequest {
  email: string;
  password: string;
}

interface LoginResponse {
  accessToken: string;
  user: UserDTO;
}

// The backend's HTTP status always agrees with the envelope's `success`
// flag, so by the time we get here `response.success` is true — this just
// narrows the type to unwrap the envelope for callers.
function unwrap<T>(response: ApiResponse<T>): T {
  if (!response.success) {
    throw new Error(response.error.message);
  }
  return response.data;
}

export const authApi = apiClient.injectEndpoints({
  endpoints: (builder) => ({
    register: builder.mutation<UserDTO, RegisterRequest>({
      query: (body) => ({ url: '/auth/register', method: 'POST', body }),
      transformResponse: (response: ApiResponse<UserDTO>) => unwrap(response),
    }),
    login: builder.mutation<LoginResponse, LoginRequest>({
      query: (body) => ({ url: '/auth/login', method: 'POST', body }),
      transformResponse: (response: ApiResponse<LoginResponse>) => unwrap(response),
      async onQueryStarted(_args, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          dispatch(setCredentials({ accessToken: data.accessToken, user: data.user }));
          // Drop any cached query results from a previous account so none of
          // them survive an account switch.
          dispatch(apiClient.util.resetApiState());
        } catch {
          // Caller handles the failure via the mutation's own `error`/`.unwrap()` —
          // this just keeps a failed login from surfacing as an unhandled rejection.
        }
      },
    }),
    logout: builder.mutation<null, void>({
      query: () => ({
        url: '/auth/logout',
        method: 'POST',
        headers: { 'X-CSRF-Token': readCsrfToken() ?? '' },
      }),
      transformResponse: (response: ApiResponse<null>) => unwrap(response),
      async onQueryStarted(_args, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
        } catch {
          // Server call failed — fall through to the finally below anyway.
        } finally {
          // Clear local state even if the server call itself failed — the
          // user clicked logout, so the UI shouldn't keep showing them as
          // authenticated (or serving cached data for their account) either way.
          dispatch(clearCredentials());
          dispatch(apiClient.util.resetApiState());
        }
      },
    }),
    getMe: builder.query<UserDTO, void>({
      query: () => '/auth/me',
      transformResponse: (response: ApiResponse<UserDTO>) => unwrap(response),
      async onQueryStarted(_args, { dispatch, queryFulfilled, getState }) {
        try {
          const { data: user } = await queryFulfilled;
          // Only the access token obtained via login/silent-refresh proves a
          // real session — if that's missing here, there's nothing to attach
          // this user to, so don't fabricate credentials from the response.
          const accessToken = selectAccessToken(getState() as RootState);
          if (accessToken) {
            dispatch(setCredentials({ accessToken, user }));
          }
        } catch {
          // Caller/App bootstrap handles the failure via the query's own
          // isError state — an unauthenticated visitor just stays logged out.
        }
      },
    }),
  }),
});

export const { useRegisterMutation, useLoginMutation, useLogoutMutation, useGetMeQuery } = authApi;
