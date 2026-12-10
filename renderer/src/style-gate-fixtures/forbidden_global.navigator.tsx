export default function C() {
  navigator.sendBeacon("https://example.invalid/", "x");
  return null;
}
