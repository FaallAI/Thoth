// A destructuring default reads a global without naming it as a callee.
export default function C({ f = fetch }: { f?: typeof fetch }) {
  void f;
  return null;
}
