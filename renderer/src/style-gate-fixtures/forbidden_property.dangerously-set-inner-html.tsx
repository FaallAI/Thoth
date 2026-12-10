// Inline event handlers in injected HTML are eval.
export default function C() {
  return <div dangerouslySetInnerHTML={{ __html: "<img src=x onerror=alert(1)>" }} />;
}
