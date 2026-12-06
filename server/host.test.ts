import { describe, expect, it, vi } from "vitest";
import { localEndpoint, workerIdentity, nativeGoalCommand, usageReportExhausted } from "./host";

describe("제공자의 네이티브 Goal 명령 식별", () => {
  const registrations = {
    codex: { name: "goal", kind: "command", description: "Set, pause, resume, or clear the agent's goal" },
    opencode: { name: "goal", kind: "command", description: "Set a session-scoped goal and auto-continue until complete." },
    claude: { name: "goal", kind: "skill", description: "Set a goal — keep working until the condition is met" },
  };
  it.each(["codex", "opencode", "claude"] as const)("%s의 실제 등록 정보와 일치해야 한다", (source) => {
    expect(nativeGoalCommand([registrations[source]], source)).toBe(true);
    expect(nativeGoalCommand([{ ...registrations[source], description: "Custom goal skill" }], source)).toBe(false);
    expect(nativeGoalCommand([{ ...registrations[source], kind: undefined }], source)).toBe(false);
    for (const other of ["codex", "opencode", "claude"] as const) if (other !== source) expect(nativeGoalCommand([registrations[other]], source)).toBe(false);
  });
});

describe("daemon identity", () => {
  it("distinguishes workers under a persistent supervisor", async () => {
    const lookup = vi.fn(async (pid: number) => ({ parent: 100, started: pid === 200 ? "Mon Oct 19 10:00:00 2026" : "Tue Oct 20 10:00:00 2026" }));
    expect(await workerIdentity(200, 100, lookup)).not.toBe(await workerIdentity(201, 100, lookup));
  });
  it("does not change identity when only a plugin child is replaced", async () => {
    const lookup = async (pid: number) => ({ parent: pid === 200 ? 100 : 200, started: `start-${pid}` });
    expect(await workerIdentity(301, 100, lookup)).toBe(await workerIdentity(302, 100, lookup));
  });
  it("does not confuse a reused PID with the old worker", async () => {
    expect(await workerIdentity(200, 100, async () => ({ parent: 100, started: "first" }))).not.toBe(await workerIdentity(200, 100, async () => ({ parent: 100, started: "second" })));
  });
  it("rejects a home owned by an unrelated process", async () => {
    await expect(workerIdentity(200, 999, async () => ({ parent: 1, started: "start" }))).rejects.toThrow(/another daemon/);
  });
  it.each(["localhost:6767", "127.0.0.1:6767", "[::1]:6767", "0.0.0.0:6767", "[::]:6767"])("allows loopback %s", (listen) => {
    expect(localEndpoint(listen).url).toMatch(/^ws:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):6767\/ws$/);
  });
  it.each(["example.com:6767", "user:password@127.0.0.1:6767", "127.0.0.1:6767/elsewhere", "127.0.0.1:6767?token=value", "unix://", "unix://relative"])("rejects nonlocal or modified target %s", (listen) => {
    expect(() => localEndpoint(listen)).toThrow();
  });
  it("supports a local Unix socket", () => { expect(localEndpoint("unix:///tmp/test-paseo.sock")).toEqual({ url: "ws://localhost/ws", socketPath: "/tmp/test-paseo.sock" }); });
});

describe("계정 사용량 소진 판정", () => {
  const now = Date.parse("2026-12-06T14:30:00Z");
  const weekly = (window: { usedPct?: number | null; remainingPct?: number | null; resetsAt?: string | null }) => ({ id: "weekly", label: "Weekly", ...window });
  it.each([
    ["남은 양이 0이고 아직 초기화 전", { windows: [weekly({ usedPct: 100, remainingPct: 0, resetsAt: "2026-12-10T07:30:11Z" })], balances: [{ id: "credits", label: "Credits", remaining: 0, unit: "credits" }] }, true],
    ["사용률만 100%이고 초기화 시각을 모름", { windows: [weekly({ usedPct: 100, resetsAt: null })] }, true],
    ["초기화 시각이 이미 지남", { windows: [weekly({ remainingPct: 0, resetsAt: "2026-12-06T14:00:00Z" })] }, false],
    ["크레딧이 남아 있음", { windows: [weekly({ remainingPct: 0, resetsAt: "2026-12-10T07:30:11Z" })], balances: [{ id: "credits", label: "Credits", remaining: 12, unit: "credits" }] }, false],
    ["남은 양이 있음", { windows: [weekly({ usedPct: 99.5, remainingPct: 0.5 })] }, false],
    ["사용량 정보가 없음", { windows: [weekly({ usedPct: null, remainingPct: null })] }, false],
  ])("%s", (_name, report, expected) => {
    expect(usageReportExhausted({ status: "available", ...report }, now)).toBe(expected);
  });
  it.each(["unavailable", "error"])("%s 보고는 소진으로 보지 않는다", (status) => {
    expect(usageReportExhausted({ status }, now)).toBe(false);
  });
});
