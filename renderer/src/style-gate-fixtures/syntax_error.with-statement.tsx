// with is a syntax error in module code.
export default function C() {
  with (Math) {
    void max;
  }
  return null;
}
