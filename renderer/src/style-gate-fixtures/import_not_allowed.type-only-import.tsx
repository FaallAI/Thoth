// Type imports vanish from the JavaScript but make the type checker read the file.
import type { Secret } from "../../../../etc/secret";
export default function C(_: Partial<Secret>) {
  return null;
}
