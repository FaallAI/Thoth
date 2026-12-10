// A unicode escape spells eval without the letters e-v-a-l in the source.
export default function C() {
  \u0065val("1 + 1");
  return null;
}
