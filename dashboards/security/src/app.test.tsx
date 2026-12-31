import { Api, errorMessage, totp } from "@qatra/api-client";
import { ToastHost } from "@qatra/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseDetail } from "./pages/Cases";
import Audit from "./pages/Audit";
import Evidence from "./pages/Evidence";
import UserDetail from "./pages/UserDetail";
import Login from "./pages/Login";
import Devices from "./pages/Devices";
import SecuritySettings from "./pages/SecuritySettings";
import { NEXT_STATUS } from "./lib";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let calls: { url: string; method: string; body?: any }[] = [];
function mockFetch(routes: Record<string, (b: any) => Response>) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const key = `${init.method ?? "GET"} ${url.replace("/api/v1", "").split("?")[0]}`;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method: init.method ?? "GET", body });
    return routes[key] ? routes[key](body) : json({ detail: "not_found" }, 404);
  }));
}
const wrap = (ui: React.ReactNode, path = "/") => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastHost><MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter></ToastHost></QueryClientProvider>);
afterEach(() => vi.unstubAllGlobals());

const CASE = { id: "c1", case_number: "QTR-2026-0001", title: "حقن SQL من 203.0.113.7", attack_type: "sql_injection", severity: "high", status: "open", src_ips: ["203.0.113.7"], ai_confidence: 0.97,
  first_seen_at: "2026-06-01T10:00:00Z", last_seen_at: "2026-06-01T10:01:00Z", assigned_to: null, summary: null, root_cause: null, lessons_learned: null, closed_at: null,
  detections: [], actions: [{ id: "a1", action: "block_ip", automatic: true, status: "done", result: null, executed_at: "2026-06-01T10:00:05Z" }], timeline: [] };
const EV = { id: "e1", evidence_number: "EV-QTR-2026-0001-01", kind: "api_log", size_bytes: 120, sha256_plain: "a".repeat(64) };

describe("security dashboard", () => {
  it("accepts only super_admin accounts", async () => {
    mockFetch({ "POST /auth/login": () => json({ access_token: "t" }), "GET /auth/me": () => json({ id: "1", role: "admin", full_name: "x", email: "a@b.c", mfa_enabled: false }), "POST /auth/logout": () => json({}, 200) });
    const a = new Api();
    await expect(a.login("a@b.c", "pw", ["super_admin"])).rejects.toMatchObject({ code: "forbidden" });
    expect(a.user).toBeNull();
  });
  it("login shows the MFA step for a super admin", async () => {
    mockFetch({ "POST /auth/login": () => json({ mfa_required: true, mfa_setup_required: false, mfa_token: "m" }) });
    wrap(<Login />);
    fireEvent.change(screen.getByLabelText("البريد الإلكتروني"), { target: { value: "s@x.com" } });
    fireEvent.change(screen.getByLabelText("كلمة المرور"), { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "تسجيل الدخول" }));
    expect(await screen.findByLabelText(/رمز التحقق/)).toBeInTheDocument();
  });
  it("first login: shows the MFA secret, then enables MFA with the mfa token and finishes the login", async () => {
    mockFetch({ "POST /auth/login": () => json({ mfa_required: false, mfa_setup_required: true, mfa_token: "m" }),
      "POST /auth/mfa/setup": () => json({ secret: "ABCDEFGHIJKLMNOP", otpauth_uri: "otpauth://totp/Qatra:s?secret=ABCDEFGHIJKLMNOP" }),
      "POST /auth/mfa/enable": () => json({ access_token: "t" }), "GET /auth/me": () => json({ id: "1", role: "super_admin", full_name: "x", email: "s@x.com", mfa_enabled: true }) });
    wrap(<Login />);
    fireEvent.change(screen.getByLabelText("البريد الإلكتروني"), { target: { value: "s@x.com" } });
    fireEvent.change(screen.getByLabelText("كلمة المرور"), { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "تسجيل الدخول" }));
    expect(await screen.findByText("ABCD EFGH IJKL MNOP")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/رمز التحقق/), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "تفعيل والدخول" }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/auth/mfa/enable") && c.body.code === "123456")).toBe(true));
    const enable = (vi.mocked(fetch).mock.calls.find(([u]) => String(u).endsWith("/auth/mfa/enable"))![1] as RequestInit).headers as Headers;
    expect(enable.get("Authorization")).toBe("Bearer m");
  });
  it("dev-skip TOTP matches the RFC 6238 test vector", async () => {
    expect(await totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59_000)).toBe("287082");
    expect(await totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 1111111109_000)).toBe("081804");
  });
  it("case workflow offers only legal transitions", () => {
    expect(NEXT_STATUS.open).not.toContain("recovered");
    expect(NEXT_STATUS.closed).toEqual([]);
    expect(NEXT_STATUS.false_positive).toEqual([]);
  });
  it("case detail: verify shows ✗ on tampering, download demands a reason", async () => {
    mockFetch({
      "GET /security/cases/c1": () => json(CASE), "GET /security/cases/c1/evidence": () => json({ items: [EV] }), "GET /security/cases/c1/reports": () => json({ items: [] }),
      "GET /security/users": () => json({ total: 0, items: [] }),
      "POST /security/evidence/e1/verify": () => json({ integrity_ok: false, reason: "cipher_hash_mismatch", evidence_number: EV.evidence_number }),
      "POST /security/evidence/e1/download": () => json({ detail: "integrity_failure:cipher_hash_mismatch" }, 409),
    });
    wrap(<Routes><Route path="/cases/:id" element={<CaseDetail />} /></Routes>, "/cases/c1");
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("QTR-2026-0001");
    fireEvent.click(await screen.findByRole("button", { name: "فحص السلامة" }));
    expect(await screen.findByText("✗ تالف")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "تنزيل" }));
    const confirm = await screen.findByRole("button", { name: "تأكيد" });
    expect(confirm).toBeDisabled();                                           // no reason yet
    fireEvent.change(screen.getByRole("dialog").querySelector("input")!, { target: { value: "تحقق" } });
    expect(confirm).toBeDisabled();                                           // 5 chars minimum
    fireEvent.change(screen.getByRole("dialog").querySelector("input")!, { target: { value: "تحقيق في الحادثة" } });
    expect(confirm).not.toBeDisabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith("/download"))?.body).toEqual({ reason: "تحقيق في الحادثة" }));
    expect(errorMessage({ status: 409, code: "integrity_failure:cipher_hash_mismatch", message: "", name: "ApiError" } as any)).toBeTruthy();
  });
  it("device credentials are shown once with a warning", async () => {
    mockFetch({ "GET /security/devices": () => json({ total: 1, items: [{ id: "d1", mqtt_client_id: "qatra-sn-9", type: "sensor_node", mac: "AA", trust_status: "approved", last_seen_at: null }] }),
      "POST /security/devices/d1/credentials": () => json({ mqtt_username: "qatra-sn-9", mqtt_password: "s3cret-value" }) });
    wrap(<Devices />);
    fireEvent.click(await screen.findByRole("button", { name: /إصدار بيانات اعتماد/ }));
    expect(await screen.findByText("s3cret-value")).toBeInTheDocument();
    expect(screen.getByText(/تُعرض مرة واحدة/)).toBeInTheDocument();
  });
  it("settings: MFA is shown as mandatory and unchanged values are not sent", async () => {
    const settings = { brute_force_threshold: 5, "playbook.xss": true, admin_ip_allowlist: [], notify_min_severity: "high", mfa_required_super_admin: true };
    mockFetch({ "GET /security/settings": () => json({ settings, defaults: settings }), "PUT /security/settings": () => json({ settings }) });
    wrap(<SecuritySettings />);
    expect(await screen.findByText(/إلزامية/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("XSS"));
    fireEvent.click(screen.getByRole("button", { name: "حفظ التغييرات" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ values: { "playbook.xss": false } }));
  });
});

describe("security dashboard: investigation pages", () => {
  it("manual action sends only the chosen target, with explicit confirmation", async () => {
    mockFetch({ "GET /security/cases/c1": () => json(CASE), "GET /security/cases/c1/evidence": () => json({ items: [] }), "GET /security/cases/c1/reports": () => json({ items: [] }),
      "GET /security/users": () => json({ total: 1, items: [{ id: "u1", full_name: "سالم", email: "s@x.com", role: "farmer" }] }), "POST /security/cases/c1/actions": () => json({ id: "a1" }, 201) });
    wrap(<Routes><Route path="/cases/:id" element={<CaseDetail />} /></Routes>, "/cases/c1");
    expect(await screen.findByText(/T1190/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "إجراء يدوي" }));
    fireEvent.change(screen.getByLabelText("الإجراء"), { target: { value: "revoke_sessions" } });
    expect(screen.getByRole("button", { name: /^تنفيذ/ })).toBeDisabled();
    await screen.findByText(/سالم · s@x.com/);
    fireEvent.change(screen.getByLabelText("الحساب"), { target: { value: "u1" } });
    fireEvent.click(screen.getByRole("button", { name: /^تنفيذ/ }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith("/actions") && c.method === "POST")?.body).toEqual({ action: "revoke_sessions", confirm: true, user_id: "u1" }));
  });
  it("user page: a forced reset shows the temporary password once; a super admin has no such action", async () => {
    const U = { id: "u1", full_name: "سالم", email: "s@x.com", role: "farmer", status: "active", mfa_enabled: false, failed_login_count: 0, sessions: [], attempts: [], cases: [] };
    mockFetch({ "GET /security/users/u1": () => json(U), "GET /security/users/u2": () => json({ ...U, id: "u2", role: "super_admin" }), "POST /security/users/u1/force-password-reset": () => json({ temporary_password: "Qt1-temporary", login: "s@x.com" }, 201) });
    const page = (id: string) => wrap(<Routes><Route path="/users/:id" element={<UserDetail />} /></Routes>, `/users/${id}`);
    const v = page("u1");
    fireEvent.click(await screen.findByRole("button", { name: "إعادة تعيين كلمة المرور" }));
    fireEvent.click(await screen.findByRole("button", { name: "تأكيد" }));
    expect(await screen.findByText("Qt1-temporary")).toBeInTheDocument();
    v.unmount();
    page("u2");
    expect(await screen.findByText(/محمي/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "إعادة تعيين كلمة المرور" })).toBeNull();
  });
  it("audit: a broken chain names the failing row", async () => {
    mockFetch({ "GET /security/audit-logs": () => json({ total: 0, items: [] }), "GET /security/audit-logs/verify-chain": () => json({ valid: false, checked: 7, first_bad_seq: 7 }), "GET /security/custody/verify-chain": () => json({ valid: true, checked: 3, first_bad_id: null }) });
    wrap(<Audit />);
    fireEvent.click(await screen.findByRole("button", { name: "التحقق من السلاسل" }));
    expect(await screen.findByText(/مكسورة عند #7/)).toBeInTheDocument();
  });
  it("evidence vault: verify-all reports the damaged item", async () => {
    mockFetch({ "GET /security/evidence": () => json({ total: 1, total_items: 1, total_bytes: 2048, items: [{ ...EV, case_id: "c1", case_number: "QTR-2026-0001" }] }), "POST /security/evidence/verify-all": () => json({ checked: 1, failed: [{ evidence_number: "EV-BAD", reason: "x" }] }), "GET /security/custody/verify-chain": () => json({ valid: true, checked: 2 }) });
    wrap(<Evidence />);
    await screen.findByText("QTR-2026-0001");
    fireEvent.click(await screen.findByRole("button", { name: /فحص سلامة الكل/ }));
    expect(await screen.findByText("EV-BAD")).toBeInTheDocument();
    expect(screen.getByText("يوجد تلف")).toBeInTheDocument();
  });
});
