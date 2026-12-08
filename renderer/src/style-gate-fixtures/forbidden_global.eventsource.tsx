export default function C() {
  new EventSource("https://example.invalid/");
  return null;
}
