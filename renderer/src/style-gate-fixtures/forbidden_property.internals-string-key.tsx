import * as R from "react";
const key = "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE";
export default function C() {
  return <div>{String((R as any)[key])}</div>;
}
