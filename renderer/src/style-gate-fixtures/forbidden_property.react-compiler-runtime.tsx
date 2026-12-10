import * as R from "react";
export default function C() {
  return <div>{String((R as any).__COMPILER_RUNTIME)}</div>;
}
