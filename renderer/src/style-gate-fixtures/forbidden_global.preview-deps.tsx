// The preview passes __deps and __exports; a module may not touch them.
declare const __deps: Record<string, unknown>;
export default function C() {
  void __deps;
  return null;
}
