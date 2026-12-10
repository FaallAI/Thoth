// A destructuring pattern reads the member without a member expression.
export default function C({ w }: { w: any }) {
  const { document: d } = w;
  void d;
  return null;
}
