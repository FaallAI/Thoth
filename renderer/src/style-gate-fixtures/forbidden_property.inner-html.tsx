export default function C() {
  return <div ref={(el) => { if (el) el.innerHTML = "<img src=x onerror=alert(1)>"; }} />;
}
