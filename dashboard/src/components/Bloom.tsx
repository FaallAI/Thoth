import { cn } from "@/lib/utils";

/** Small-size Adrie Bloom. The surrounding action or status supplies the accessible name. */
export function Bloom({ active = false, className }: { active?: boolean; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 100 100" fill="currentColor" className={cn("size-4 shrink-0", active && "bloom-active", className)}>
      {[0, 72, 144, 216, 288].map((angle) => (
        <path
          key={angle}
          transform={`rotate(${angle} 50 50) translate(10 0) scale(.8)`}
          d="M40 39C25 35 22 11 38 4C51 -1 66 6 71 16Q73 20 69 20C58 20 55 44 40 39Z"
        />
      ))}
    </svg>
  );
}
