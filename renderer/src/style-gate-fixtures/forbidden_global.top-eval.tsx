// In the render page top === window.
export default function C() {
  (top as any).eval("1");
  return null;
}
