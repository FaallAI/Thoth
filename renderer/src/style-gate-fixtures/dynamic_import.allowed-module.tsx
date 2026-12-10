// import() is refused even for an allowed module.
export default function C() {
  void import("remotion");
  return null;
}
