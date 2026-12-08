export default function C() {
  return <div>{sessionStorage.getItem("token")}</div>;
}
