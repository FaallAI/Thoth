// A getter hides the global read behind a property access.
const box = {
  get g() {
    return globalThis;
  },
};
export default function C() {
  void box.g;
  return null;
}
