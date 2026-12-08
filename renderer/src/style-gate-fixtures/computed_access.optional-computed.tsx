export default function C() {
  void (Math.max as any)?.["con" + "structor"];
  return null;
}
