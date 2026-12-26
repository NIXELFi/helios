import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepChannel } from "../realtime-channel";

/** A client whose every channel hands back its own status callback. */
function fakeClient(withAuth: boolean | "hang" = false) {
  const statusCbs: ((status: string, err?: unknown) => void)[] = [];
  const names: string[] = [];
  const order: string[] = [];
  const client: Record<string, unknown> = {
    channel: vi.fn((name: string) => {
      names.push(name);
      order.push("channel");
      const ch = {
        on: vi.fn(() => ch),
        subscribe: vi.fn((cb: (status: string, err?: unknown) => void) => {
          statusCbs.push(cb);
          return ch;
        }),
      };
      return ch;
    }),
    removeChannel: vi.fn(),
  };
  if (withAuth) {
    client.auth = {
      getSession: vi.fn(() => {
        order.push("getSession");
        return withAuth === "hang" ? new Promise(() => {}) : Promise.resolve({ data: { session: { access_token: "fresh" } } });
      }),
    };
  }
  /** Status of the newest channel; `at` picks an older one. */
  const fire = (status: string, err?: unknown, at = statusCbs.length - 1) => statusCbs[at]?.(status, err);
  return { client, names, order, fire, channels: () => statusCbs.length };
}

const opts = { label: "[t]", name: "t:1", build: (ch: any) => ch };

describe("keepChannel", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.useFakeTimers();
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    info = vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("warns once for an outage, not once per failed retry, and ignores the CLOSED of a replaced channel", async () => {
    const h = fakeClient();
    const stop = keepChannel(h.client, opts);
    h.fire("SUBSCRIBED");
    for (let i = 0; i < 5; i++) {
      h.fire("CHANNEL_ERROR", { message: "socket closed: 1006" });
      await vi.advanceTimersByTimeAsync(30000);
      h.fire("CLOSED", undefined, h.channels() - 2); // our own teardown of the old one
    }
    expect(h.channels()).toBe(6);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("socket closed: 1006");
    h.fire("SUBSCRIBED");
    expect(info).toHaveBeenCalledTimes(1);
    expect(String(info.mock.calls[0]![0])).toContain("connected again");
    stop();
  });

  it("freshens the session at once when it drops, and again before a rebuild", async () => {
    const h = fakeClient(true);
    const stop = keepChannel(h.client, opts);
    h.fire("CHANNEL_ERROR", { message: "InvalidJWTToken: Token has expired 31010 seconds ago" });
    expect(h.order).toEqual(["channel", "getSession"]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.order).toEqual(["channel", "getSession", "getSession", "channel"]);
    stop();
  });

  it("a channel the server closed is built again, once", async () => {
    const h = fakeClient();
    const stop = keepChannel(h.client, opts);
    h.fire("SUBSCRIBED");
    h.fire("CLOSED");
    h.fire("CLOSED");
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.channels()).toBe(2);
    h.fire("SUBSCRIBED");
    await vi.advanceTimersByTimeAsync(60000);
    expect(h.channels()).toBe(2);
    expect(warn).toHaveBeenCalledTimes(1);
    stop();
  });

  it("our own close is not news, however soon it is told", async () => {
    const h = fakeClient();
    // realtime-js can tell CLOSED inside removeChannel itself.
    h.client.removeChannel = vi.fn(() => h.fire("CLOSED"));
    const stop = keepChannel(h.client, opts);
    h.fire("SUBSCRIBED");
    h.fire("CHANNEL_ERROR");
    await vi.advanceTimersByTimeAsync(5000);
    h.fire("SUBSCRIBED");
    await vi.advanceTimersByTimeAsync(60000);
    expect(h.channels()).toBe(2);
    stop();
    await vi.advanceTimersByTimeAsync(60000);
    expect(h.channels()).toBe(2);
  });

  it("a getSession that never answers does not hold the rebuild", async () => {
    const h = fakeClient("hang");
    const stop = keepChannel(h.client, opts);
    h.fire("CHANNEL_ERROR");
    await vi.advanceTimersByTimeAsync(5000 + 5000);
    expect(h.channels()).toBe(2);
    stop();
  });

  it("the library rejoining by itself cancels the pending rebuild", async () => {
    const h = fakeClient();
    const stop = keepChannel(h.client, opts);
    h.fire("SUBSCRIBED");
    h.fire("CHANNEL_ERROR");
    h.fire("SUBSCRIBED"); // realtime-js rejoined the same channel
    await vi.advanceTimersByTimeAsync(60000);
    expect(h.channels()).toBe(1);
    expect(h.client.removeChannel).not.toHaveBeenCalled();
    stop();
  });

  it("a rebuild never reuses the topic of the channel that is still leaving", async () => {
    const h = fakeClient();
    const stop = keepChannel(h.client, opts);
    h.fire("CHANNEL_ERROR");
    await vi.advanceTimersByTimeAsync(5000);
    h.fire("CHANNEL_ERROR");
    await vi.advanceTimersByTimeAsync(10000);
    expect(h.names).toEqual(["t:1", "t:1:2", "t:1:3"]);
    stop();
  });

  it("online and visibilitychange together rebuild once", async () => {
    const h = fakeClient(true);
    const stop = keepChannel(h.client, opts);
    h.fire("CHANNEL_ERROR");
    await vi.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.channels()).toBe(2);
    stop();
  });

  it("retries at once when the network comes back", async () => {
    const h = fakeClient();
    const stop = keepChannel(h.client, opts);
    h.fire("CHANNEL_ERROR");
    expect(h.channels()).toBe(1);
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.channels()).toBe(2);
    // The pending backoff was cancelled, not run as well.
    await vi.advanceTimersByTimeAsync(60000);
    expect(h.channels()).toBe(2);
    stop();
  });

  it("does nothing on wake while connected", async () => {
    const h = fakeClient();
    const stop = keepChannel(h.client, opts);
    h.fire("SUBSCRIBED");
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.channels()).toBe(1);
    stop();
  });

  it("stops listening and retrying after teardown", async () => {
    const h = fakeClient();
    const stop = keepChannel(h.client, opts);
    h.fire("CHANNEL_ERROR");
    stop();
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(60000);
    expect(h.channels()).toBe(1);
    expect(h.client.removeChannel).toHaveBeenCalledTimes(1);
  });
});
