// React's internals hold the live hook dispatcher: swapping useRef there captures another component's DOM node.
import * as R from "react";
export default function C() {
  const d = (R as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE.H;
  return <div>{String(d)}</div>;
}
