// An iframe node hands out its window.
export default function C() {
  return <div ref={(el: any) => void el?.contentWindow} />;
}
