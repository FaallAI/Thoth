export default function C() {
  (parent as any).Function("return 1")();
  return null;
}
