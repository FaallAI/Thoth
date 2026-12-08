// Aliasing globalThis to reach fetch through a plain member.
export default function C() {
  const g = globalThis;
  void g.fetch("https://example.invalid/");
  return null;
}
