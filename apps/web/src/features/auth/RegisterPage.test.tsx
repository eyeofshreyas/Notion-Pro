import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { RegisterPage } from './RegisterPage';
import authReducer from '../../store/authSlice';
import { apiClient } from '../../services/apiClient';

function buildStore() {
  return configureStore({
    reducer: {
      auth: authReducer,
      [apiClient.reducerPath]: apiClient.reducer,
    },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(apiClient.middleware),
  });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('shows a distinct message when registration succeeds but the chained login fails', async () => {
  // Registration itself succeeds, but the follow-up login call (used to
  // establish a session right after signup) comes back unauthorized — the
  // account now exists, so this must not look like a failed registration.
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.includes('/auth/register')) {
        return jsonResponse(201, { success: true, data: { id: '1', name: 'A', email: 'a@b.com' } });
      }
      if (url.includes('/auth/login')) {
        return jsonResponse(401, { success: false, error: { message: 'unauthorized' } });
      }
      throw new Error(`unexpected fetch to ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/register']}>
        <RegisterPage />
      </MemoryRouter>
    </Provider>,
  );

  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'A' } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

  await waitFor(() => {
    expect(
      screen.getByText('Account created, but automatic sign-in failed — please log in.'),
    ).toBeInTheDocument();
  });

  // The form isn't left silently stuck: the submit button is re-enabled
  // once the failed chained login settles.
  expect(screen.getByRole('button', { name: 'Create account' })).not.toBeDisabled();
});
