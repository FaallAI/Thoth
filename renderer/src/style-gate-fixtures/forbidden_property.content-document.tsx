// An iframe node hands out its document.
export default function C() {
  return <div ref={(el: any) => void el?.contentDocument} />;
}
