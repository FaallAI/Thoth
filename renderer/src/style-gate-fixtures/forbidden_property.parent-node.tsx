export default function C() {
  return <div ref={(el) => void el?.parentNode} />;
}
