// Only numeric literals and plain identifiers may index.
export default function C() {
  void (Math as any)["max"];
  return null;
}
