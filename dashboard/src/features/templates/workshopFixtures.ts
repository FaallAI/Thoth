// Shared fakes for the workshop tests.
import type { StyleHarnessRun } from "@/api/templates-skills";

export function harnessRun(overrides: Partial<StyleHarnessRun> = {}): StyleHarnessRun {
  return {
    run_id: "shr_" + "a".repeat(24), template_id: "tpl_a", kind: "edit", prompt: "make it loud", base_revision: 1,
    provider_id: "p", model_id: "m", cap_usd: 5, estimate_usd: 1.25, spent_usd: 0.4, rounds: 1, status: "running",
    events: [], preview: {}, result_revision: null, summary: "", failure_code: null,
    created_at: "2026-12-09T00:00:00Z", updated_at: "2026-12-09T00:00:00Z", ...overrides,
  } as StyleHarnessRun;
}
