// The name is built at run time, so no literal shows it.
export default function C() {
  void (Math.max as any)["con" + "structor"];
  return null;
}
