import { ZodError } from 'zod';

/**
 * `instanceof ZodError` fails when a schema comes from another copy of zod
 * (e.g. a linked workspace package), so also accept anything shaped like one.
 */
export function isZodError(error: unknown): error is ZodError {
  if (error instanceof ZodError) return true;
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'ZodError' &&
    Array.isArray((error as { issues?: unknown }).issues)
  );
}
