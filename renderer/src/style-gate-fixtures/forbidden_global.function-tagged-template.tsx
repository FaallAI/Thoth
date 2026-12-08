// A tagged template calls Function without parentheses.
export default function C() {
  (Function as any)`return this`;
  return null;
}
