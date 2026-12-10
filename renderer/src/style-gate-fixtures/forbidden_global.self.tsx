export default function C() {
  self.postMessage("leak");
  return null;
}
