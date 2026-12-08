export default function C() {
  postMessage("leak", "*");
  return null;
}
