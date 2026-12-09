export default function C() {
  const go = ({ location: l }: any) => l.assign("/?d=1");
  void go;
  return <div />;
}
