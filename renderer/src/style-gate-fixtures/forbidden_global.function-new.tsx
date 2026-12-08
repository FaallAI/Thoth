// The Function constructor is eval.
export default function C() {
  new Function("return this")();
  return null;
}
