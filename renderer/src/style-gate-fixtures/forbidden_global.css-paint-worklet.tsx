export default function C() {
  (CSS as any).paintWorklet.addModule("data:text/javascript,1");
  return null;
}
