import { Api, errorMessage, ApiError } from "@qatra/api-client";
import { ToastHost, fmtNum, fmtDateTime } from "@qatra/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Login from "./pages/Login";
import ValvesPumps from "./pages/ValvesPumps";
import { FarmerDetail, Farmers } from "./pages/Farmers";
import { LineForm } from "./pages/Farms";
import { IrrigateDialog, type Line } from "./pages/IrrigateDialog";
import { api } from "./lib";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let calls: { url: string; method: string; body?: any; auth?: string | null }[] = [];
function mockFetch(routes: Record<string, (b: any) => Response>) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const key = `${init.method ?? "GET"} ${url.replace("/api/v1", "").split("?")[0]}`;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method: init.method ?? "GET", body, auth: new Headers(init.headers).get("Authorization") });
    const h = routes[key];
    return h ? h(body) : json({ detail: "not_found" }, 404);
  }));
}
const wrap = (ui: React.ReactNode, at = "/") => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastHost><MemoryRouter initialEntries={[at]}>{ui}</MemoryRouter></ToastHost></QueryClientProvider>);

afterEach(() => vi.unstubAllGlobals());

describe("formatting", () => {
  it("uses Western digits and Tripoli time", () => {
    expect(fmtNum(1234.5, 1)).toBe("1,234.5");
    expect(fmtDateTime("2026-06-01T10:00:00Z")).toMatch(/12:00/); // 10:00 UTC = 12:00 in Tripoli (UTC+2)
    expect(fmtDateTime("2026-06-01T10:00:00Z")).not.toMatch(/[٠-٩]/);
  });
});

describe("api client", () => {
  it("keeps the token in memory, refreshes once on 401 and retries", async () => {
    let n = 0;
    mockFetch({
      "POST /auth/refresh": () => json({ access_token: "fresh" }),
      "GET /admin/farms": () => (n++ === 0 ? json({ detail: "invalid_token" }, 401) : json({ total: 0, items: [] })),
    });
    const a = new Api();
    expect(await a.get("/admin/farms")).toEqual({ total: 0, items: [] });
    expect(calls.filter((c) => c.url.endsWith("/auth/refresh"))).toHaveLength(1);
    expect(calls.at(-1)?.auth).toBe("Bearer fresh");
  });
  it("rejects a non-admin account and logs it out", async () => {
    mockFetch({
      "POST /auth/login": () => json({ access_token: "t" }),
      "GET /auth/me": () => json({ id: "1", full_name: "x", email: "f@x.com", role: "farmer", mfa_enabled: false }),
      "POST /auth/logout": () => json({}, 204),
    });
    const a = new Api();
    await expect(a.login("f@x.com", "pw", ["admin"])).rejects.toMatchObject({ code: "forbidden" });
    expect(a.user).toBeNull();
    expect(calls.some((c) => c.url.endsWith("/auth/logout"))).toBe(true);
  });
  it("maps backend codes to Arabic and never leaks raw details", () => {
    expect(errorMessage(new ApiError(409, "already_irrigating"))).toBe("الري جارٍ بالفعل في هذا الخط.");
    expect(errorMessage(new ApiError(500, "boom"))).toBe("خطأ في الخادم.");
  });
});

describe("login page", () => {
  beforeEach(() => mockFetch({ "POST /auth/refresh": () => json({ detail: "invalid_token" }, 401) }));
  it("validates input before calling the API and shows a generic error for bad credentials", async () => {
    wrap(<Login />);
    fireEvent.click(screen.getByRole("button", { name: "تسجيل الدخول" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("أدخل بريداً إلكترونياً صحيحاً");
    expect(calls).toHaveLength(0);
    mockFetch({ "POST /auth/login": () => json({ detail: "invalid_credentials" }, 401) });
    fireEvent.change(document.querySelector('input[type="email"]')!, { target: { value: "a@b.com" } });
    fireEvent.change(document.querySelector('input[type="password"]')!, { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "تسجيل الدخول" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("البريد الإلكتروني أو كلمة المرور غير صحيحة."));
  });
  it("moves to the MFA step when the API asks for it", async () => {
    mockFetch({ "POST /auth/login": () => json({ mfa_required: true, mfa_token: "m" }) });
    wrap(<Login />);
    fireEvent.change(document.querySelector('input[type="email"]')!, { target: { value: "a@b.com" } });
    fireEvent.change(document.querySelector('input[type="password"]')!, { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "تسجيل الدخول" }));
    expect(await screen.findByLabelText(/رمز التحقق/)).toBeInTheDocument();
  });
});

describe("valve test", () => {
  it("asks for confirmation and sends confirm=true, capped at 5 minutes", async () => {
    api.user = { id: "1", full_name: "a", email: "a@b.c", role: "admin", mfa_enabled: false };
    mockFetch({
      "GET /admin/valves": () => json({ items: [{ id: "v1", line_name: "طماطم 1", driver: "gateway_gpio", relay_channel: 1, normally_closed: true, state: "closed" }] }),
      "GET /admin/pumps": () => json({ items: [] }),
      "POST /admin/valves/v1/test": () => json({ status: "queued" }, 202),
    });
    wrap(<ValvesPumps />);
    fireEvent.click(await screen.findByRole("button", { name: "اختبار" }));
    expect(calls.some((c) => c.method === "POST")).toBe(false); // opening the dialog sends nothing
    const input = screen.getByDisplayValue("1");
    fireEvent.change(input, { target: { value: "9" } });
    expect(screen.getByText("من 0 إلى 5 دقائق")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "تشغيل الاختبار" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "تشغيل الاختبار" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ confirm: true, duration_min: 2 }));
  });
});

describe("users and their farms", () => {
  const u = { id: "u1", full_name: "سالم", email: null, phone: "+218911111111", status: "active", farms: 2 };
  const farm = (n: number) => ({ id: `f${n}`, name: `مزرعة ${n}`, owner_id: "u1", owner_name: "سالم", lines: n });
  it("creates a user, opens their page and adds a farm that belongs to them", async () => {
    mockFetch({
      "GET /admin/users": () => json({ total: 1, items: [u] }), "POST /admin/users": () => json({ id: "u1" }, 201), "GET /admin/users/u1": () => json(u),
      "GET /admin/farms": () => json({ total: 2, items: [farm(1), farm(2)] }), "POST /admin/farms": () => json({ id: "f3" }, 201),
    });
    wrap(<Routes><Route path="/farmers" element={<Farmers />} /><Route path="/farmers/:id" element={<FarmerDetail />} /><Route path="/farms/:id" element={<p>صفحة المزرعة</p>} /></Routes>, "/farmers");
    fireEvent.click(await screen.findByRole("button", { name: "+ إضافة مزارع" }));
    fireEvent.change(screen.getByLabelText(/الاسم الكامل/), { target: { value: "سالم" } });
    fireEvent.change(screen.getByLabelText(/رقم الهاتف/), { target: { value: "0911111111" } });
    fireEvent.change(screen.getByLabelText(/كلمة مرور مبدئية/), { target: { value: "Strong-Pass-1234" } });
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));
    expect(await screen.findByText("مزرعة 1")).toBeInTheDocument();
    expect(screen.getByText("مزرعة 2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "+ إضافة مزرعة" }));
    fireEvent.change(screen.getByLabelText(/اسم المزرعة/), { target: { value: "مزرعة 3" } });
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));
    expect(await screen.findByText("صفحة المزرعة")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST" && c.url.endsWith("/admin/farms"))?.body).toMatchObject({ name: "مزرعة 3", owner_id: "u1" });
  });
});

describe("irrigation lines", () => {
  const line = (id: string): Line => ({ id, farm_id: "f1", name: id, mode: "manual", area_m2: 100, soil_type: "medium", irrigation_method: "drip", flow_rate_lpm: 10, max_runtime_min: 60, moisture_target: 72,
    planting_date: "2026-03-05T00:00:00.000Z", crop: { id: "c1", name_ar: "طماطم" } });
  it("keeps planting date and target when another field is edited", async () => {
    mockFetch({ "GET /admin/crops": () => json({ items: [{ id: "c1", name_ar: "طماطم", is_active: true }] }), "GET /crops/c1/planting-check": () => json({ status: "good", suitable: true, message_ar: "موسم مناسب" }), "PATCH /admin/lines/a": () => json({}) });
    wrap(<LineForm farmId="f1" line={line("a")} onClose={() => {}} />);
    expect(await screen.findByText("موسم مناسب")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ planting_date: "2026-03-05", moisture_target: 72 }));
  });
  it("irrigates several lines by volume and reports each result", async () => {
    mockFetch({ "POST /admin/lines/a/irrigate": () => json({}, 202), "POST /admin/lines/b/irrigate": () => json({ detail: "already_irrigating" }, 409) });
    wrap(<IrrigateDialog lines={[line("a"), line("b")]} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "بالكمية" }));
    fireEvent.change(screen.getByLabelText(/الكمية/), { target: { value: "700" } });
    expect(screen.getByRole("button", { name: "بدء الري" })).toBeDisabled(); // 70 min > 60
    fireEvent.change(screen.getByLabelText(/الكمية/), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "بدء الري" }));
    expect(await screen.findByText("a: تم إرسال أمر الري")).toBeInTheDocument();
    expect(screen.getByText("b: الري جارٍ بالفعل في هذا الخط.")).toBeInTheDocument();
    expect(calls.map((c) => c.body)).toEqual([{ volume_l: 50, confirm: true }, { volume_l: 50, confirm: true }]);
  });
});
