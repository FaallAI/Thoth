declare const importScripts: (url: string) => void;
export default function C() {
  importScripts("https://example.invalid/x.js");
  return null;
}
