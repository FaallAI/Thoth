// V8 call sites expose receivers and functions.
export default function C() {
  (Error as any).prepareStackTrace = (_e: unknown, frames: any[]) => frames[0].getThis();
  return null;
}
