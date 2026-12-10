// Escape-hatch names are refused as members whatever the base object.
export default function C({ w }: { w: any }) {
  w.eval("1");
  return null;
}
