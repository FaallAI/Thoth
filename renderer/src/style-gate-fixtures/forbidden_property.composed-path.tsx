// An event's path ends at the window.
export default function C() {
  const go = (n: any) => n.addEventListener("x", (e: any) => void e.composedPath().at(-1));
  void go;
  return <div />;
}
