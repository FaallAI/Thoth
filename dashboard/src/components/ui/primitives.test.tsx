/// <reference types="bun-types" />
// What the shared controls add to Base UI: loading, the filter's radio behaviour, words on status.
import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PlainButton } from "@/components/ui/plain";
import { Segmented } from "@/components/ui/segmented";

afterEach(cleanup);

test("a loading button is busy and cannot be pressed", async () => {
  const onClick = mock();
  render(<Button loading onClick={onClick}>Save</Button>);
  const button = screen.getByRole("button", { name: "Save" });
  expect(button.getAttribute("aria-busy")).toBe("true");
  await userEvent.click(button);
  expect(onClick).not.toHaveBeenCalled();
});

test("arrow keys move the segmented choice and report it", async () => {
  const onValueChange = mock();
  function Filter() {
    const [value, setValue] = useState("all");
    return (
      <Segmented aria-label="Status" value={value} onValueChange={(next) => { setValue(next); onValueChange(next); }}
        items={[{ value: "all", label: "All" }, { value: "failed", label: "Failed" }]} />
    );
  }
  render(<Filter />);
  expect(screen.getByRole("radiogroup", { name: "Status" })).toBeDefined();
  const user = userEvent.setup();
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("radio", { name: "All" }));
  await user.keyboard("{ArrowRight}");
  expect(onValueChange).toHaveBeenLastCalledWith("failed");
  expect(screen.getByRole("radio", { name: "Failed" }).getAttribute("aria-checked")).toBe("true");
});

test("a status badge keeps its word beside its icon", () => {
  render(<Badge tone="failed"><svg aria-hidden="true" data-testid="icon" />Failed</Badge>);
  expect(screen.getByText("Failed").contains(screen.getByTestId("icon"))).toBe(true);
});

test("a plain button inside a form submits only when asked to", async () => {
  const onSubmit = mock((event: { preventDefault: () => void }) => event.preventDefault());
  render(
    <form onSubmit={onSubmit}>
      <PlainButton>Clear</PlainButton>
      <PlainButton type="submit">Send</PlainButton>
    </form>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(onSubmit).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
});
