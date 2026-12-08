// Destructuring reads a property without a member expression.
export default function C() {
  const { constructor: F } = () => 0;
  void F;
  return null;
}
