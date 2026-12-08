// A DOM node reaches the document, and the document reaches the window.
export default function C() {
  return <div ref={(el) => void el?.ownerDocument} />;
}
