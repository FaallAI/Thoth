export default function C() {
  return <div ref={(el: any) => void el?.getRootNode().defaultView} />;
}
