// Indirect eval runs in the global scope.
export default function C() {
  (0, eval)("1 + 1");
  return null;
}
