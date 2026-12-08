export default function C() {
  void WebAssembly.compile(new Uint8Array());
  return null;
}
