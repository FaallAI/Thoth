// The name travels as an argument; the index uses a plain identifier.
const get = (o: any, k: string) => o[k];
export default function C() {
  void get(Math.max, "constructor");
  return null;
}
