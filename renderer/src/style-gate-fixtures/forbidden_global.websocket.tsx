export default function C() {
  new WebSocket("wss://example.invalid/");
  return null;
}
