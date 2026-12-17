import type { TestContext } from "node:test";
import { BIQ_PRIVATE_KEY_ENV } from "../src/constants.ts";

/** Temporarily unset BIQ_PRIVATE_KEY (restored after the test). */
export function withoutBiqKey(t: TestContext): void {
  const previous = process.env[BIQ_PRIVATE_KEY_ENV];
  delete process.env[BIQ_PRIVATE_KEY_ENV];
  t.after(() => {
    if (previous === undefined) delete process.env[BIQ_PRIVATE_KEY_ENV];
    else process.env[BIQ_PRIVATE_KEY_ENV] = previous;
  });
}

/** Run `fn` with BIQ_PRIVATE_KEY set to a caller-supplied throwaway value. */
export function withBiqKey(t: TestContext, key: string): void {
  const previous = process.env[BIQ_PRIVATE_KEY_ENV];
  process.env[BIQ_PRIVATE_KEY_ENV] = key;
  t.after(() => {
    if (previous === undefined) delete process.env[BIQ_PRIVATE_KEY_ENV];
    else process.env[BIQ_PRIVATE_KEY_ENV] = previous;
  });
}
