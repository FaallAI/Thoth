export default function C() {
  return <img ref={(el) => el?.setAttribute("onerror", "alert(1)")} />;
}
