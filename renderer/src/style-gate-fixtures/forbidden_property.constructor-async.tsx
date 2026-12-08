// The constructor of an async function is AsyncFunction.
export default function C() {
  void (async () => {}).constructor;
  return null;
}
