/// <reference types="bun-types" />

import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";

import { LocaleProvider } from "@/lib/locale";

import { AuthRequestError, type Me } from "@/api/auth";
import { notifyForbidden } from "@/lib/auth-events";

import { AuthGate } from "./AuthGate";
import { useAuth } from "./auth-context";
import { LoginPage } from "./LoginPage";
import { VerifyPage } from "./VerifyPage";

afterEach(cleanup);

const ME: Me = { user_id: "usr_1", email: "alice@acme.test", display_name: "Alice", workspace_id: "ws_bootstrap", scopes: ["admin", "read", "write"], workspace: { workspace_id: "ws_bootstrap", name: "Thoth", role: "owner" }, platform_admin: true };

function Who() {
  return <p>{`signed in as ${useAuth().me.email}`}</p>;
}

function gate(me: () => Promise<Me | null>, path = "/studio") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<p>login page</p>} />
        <Route path="*" element={<LocaleProvider serverLocale="en"><AuthGate client={{ me: mock(me) }}><Who /></AuthGate></LocaleProvider>} />
      </Routes>
    </MemoryRouter>,
  );
}

test("a signed-in person sees the app", async () => {
  gate(async () => ME);
  expect(await screen.findByText("signed in as alice@acme.test")).toBeDefined();
});

test("nobody signed in goes to the login page", async () => {
  gate(async () => null);
  expect(await screen.findByText("login page")).toBeDefined();
});

test("a 403 from any API call re-checks the session and signs out when it ended", async () => {
  let current: Me | null = ME;
  gate(async () => current);
  await screen.findByText("signed in as alice@acme.test");
  current = null;
  notifyForbidden();
  expect(await screen.findByText("login page")).toBeDefined();
});

test("an unreachable control plane offers a retry instead of the login page", async () => {
  let calls = 0;
  gate(async () => {
    calls += 1;
    if (calls === 1) throw new AuthRequestError(503, null);
    return ME;
  });
  await userEvent.setup().click(await screen.findByRole("button", { name: "Try again" }));
  expect(await screen.findByText("signed in as alice@acme.test")).toBeDefined();
});

test("the login page offers the configured providers and carries next", async () => {
  render(
    <MemoryRouter initialEntries={["/login?next=%2Fstudio%2Fp%2Fd&error=not_allowed"]}>
      <LocaleProvider serverLocale="en"><LoginPage client={{ providers: mock(async () => ["github", "google"]) }} /></LocaleProvider>
    </MemoryRouter>,
  );
  expect(await screen.findByText("This account is not allowed to sign in to this workspace.")).toBeDefined();
  const google = await screen.findByRole("link", { name: "Continue with Google" });
  expect(google.getAttribute("href")).toBe("/auth/login/google?next=%2Fstudio%2Fp%2Fd");
  expect(screen.getByRole("link", { name: "Continue with GitHub" })).toBeDefined();
});

test("the env username and password sign in from the login page and report a wrong one", async () => {
  const password = mock(async (username: string, secret: string, _next: string) => {
    if (secret !== "correct horse") throw new AuthRequestError(401, "bad_credentials");
    return `/studio?u=${username}`;
  });
  const onSignedIn = mock((_target: string) => {});
  render(
    <MemoryRouter initialEntries={["/login?next=%2Fstudio"]}>
      <LocaleProvider serverLocale="en">
        <LoginPage client={{ providers: mock(async () => ["password"]), password }} onSignedIn={onSignedIn} />
      </LocaleProvider>
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Username"), "dev");
  await user.type(screen.getByLabelText("Password"), "wrong");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByText("Wrong username or password.")).toBeDefined();
  expect(onSignedIn).not.toHaveBeenCalled();
  await user.clear(screen.getByLabelText("Password"));
  await user.type(screen.getByLabelText("Password"), "correct horse");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith("/studio?u=dev"));
  expect(password).toHaveBeenLastCalledWith("dev", "correct horse", "/studio");
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.queryByText("After signing in we email you a one-time code.")).toBeNull();
});

test("with no provider configured the login page says so", async () => {
  render(<MemoryRouter initialEntries={["/login"]}><LocaleProvider serverLocale="en"><LoginPage client={{ providers: mock(async () => []) }} /></LocaleProvider></MemoryRouter>);
  expect(await screen.findByText("Sign-in is not configured on this server.")).toBeDefined();
});

test("the verify page signs in with the code and reports a wrong one", async () => {
  const verify = mock(async (code: string) => {
    if (code === "000000") throw new AuthRequestError(400, "wrong_code");
    return "/studio";
  });
  const onSignedIn = mock((_target: string) => {});
  render(
    <MemoryRouter initialEntries={["/login/verify?next=%2Fstudio"]}>
      <LocaleProvider serverLocale="en"><VerifyPage client={{ verify, resend: mock(async () => {}) }} onSignedIn={onSignedIn} /></LocaleProvider>
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  expect(screen.getByRole("link", { name: "Back to sign in" }).getAttribute("href")).toBe("/login?next=%2Fstudio");
  const input = screen.getByLabelText("Code from your email");
  expect(input.getAttribute("autocomplete")).toBe("one-time-code");
  await user.type(input, "000000");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  expect(await screen.findByText("That code is not right. Check the email and try again.")).toBeDefined();
  await user.clear(input);
  await user.type(input, "123456");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith("/studio"));
  expect(verify).toHaveBeenLastCalledWith("123456", true, "/studio");
  expect((screen.getByRole("button", { name: /Resend in/ }) as HTMLButtonElement).disabled).toBe(true);
});

test("the verify page never leaves the site, whatever the server echoes", async () => {
  const onSignedIn = mock((_target: string) => {});
  render(
    <MemoryRouter initialEntries={["/login/verify"]}>
      <LocaleProvider serverLocale="en"><VerifyPage client={{ verify: mock(async () => "/\t/evil.example"), resend: mock(async () => {}) }} onSignedIn={onSignedIn} /></LocaleProvider>
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Code from your email"), "123456");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith("/workflows"));
});

test("no divider when only one way to sign in exists", async () => {
  const page = (providers: string[]) => render(
    <MemoryRouter initialEntries={["/login"]}>
      <LocaleProvider serverLocale="en"><LoginPage client={{ providers: mock(async () => providers), password: mock(async () => "/studio") }} /></LocaleProvider>
    </MemoryRouter>,
  );
  page(["password", "google"]);
  expect(await screen.findByText("or")).toBeDefined();
  cleanup();
  page(["password"]);
  await screen.findByLabelText("Username");
  expect(screen.queryByText("or")).toBeNull();
  cleanup();
  page(["google", "github"]);
  await screen.findByRole("link", { name: "Continue with Google" });
  expect(screen.queryByText("or")).toBeNull();
});

test("a sign-in page that cannot reach the server offers a retry, not a setup message", async () => {
  let calls = 0;
  const providers = mock(async () => {
    calls += 1;
    if (calls === 1) throw new AuthRequestError(503, null);
    return ["google"];
  });
  render(<MemoryRouter initialEntries={["/login"]}><LocaleProvider serverLocale="en"><LoginPage client={{ providers }} /></LocaleProvider></MemoryRouter>);
  await userEvent.setup().click(await screen.findByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("link", { name: "Continue with Google" })).toBeDefined();
  expect(screen.queryByText("Sign-in is not configured on this server.")).toBeNull();
});
