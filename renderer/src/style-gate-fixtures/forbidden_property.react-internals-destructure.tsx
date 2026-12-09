import * as R from "react";
const { __SERVER_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: internals } = R as any;
export default function C() {
  return <div>{String(internals)}</div>;
}
