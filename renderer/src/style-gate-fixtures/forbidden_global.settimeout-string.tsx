// A string handler is eval.
export default function C() {
  setTimeout("1 + 1" as any, 0);
  return null;
}
