// A local binding named like a global is refused too: the gate does not model scope.
export default function C() {
  const fetch = (u: string) => u;
  return <div>{fetch("x")}</div>;
}
