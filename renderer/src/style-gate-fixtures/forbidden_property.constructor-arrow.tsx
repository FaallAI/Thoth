// The constructor of any function is Function.
export default function C() {
  (() => {}).constructor("return this")();
  return null;
}
