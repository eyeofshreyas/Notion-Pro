import type { Response } from 'express';
import type { ApiResponse } from '@notion-pro/shared-types';

export function ok<T>(res: Response, status: number, data: T): void {
  const response: ApiResponse<T> = { success: true, data };
  res.status(status).json(response);
}

export function fail(res: Response, status: number, message: string, code: string): void {
  const response: ApiResponse<never> = { success: false, error: { message, code } };
  res.status(status).json(response);
}
