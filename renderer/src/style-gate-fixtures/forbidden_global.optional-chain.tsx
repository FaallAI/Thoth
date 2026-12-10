export default function C() {
  void (globalThis as any)?.fetch?.("https://example.invalid/");
  return null;
}
