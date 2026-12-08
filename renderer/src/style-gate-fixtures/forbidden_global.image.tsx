// An image load is a beacon.
export default function C() {
  new Image().src = "https://example.invalid/?d=1";
  return null;
}
