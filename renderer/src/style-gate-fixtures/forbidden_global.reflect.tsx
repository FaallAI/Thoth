// Reflect.get takes the property name as a string argument.
export default function C() {
  void Reflect.get(Math, "max");
  return null;
}
