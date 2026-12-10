// Navigation through any object that holds a location.
export default function C() {
  const go = (w: any) => { w.location.href = "/?d=1"; };
  void go;
  return <div />;
}
