import { createServer } from "http";
import type { AddressInfo } from "net";
import { jest } from "@jest/globals";
import type { SessionEvent } from "@chaincraft/protocol/platform";
import { checkEventsUrl, createPlatformReporter } from "#chaincraft/platform/events.js";

const event: SessionEvent = {
  type: "session-complete",
  sessionId: "s1",
  outcome: { reason: "win-conditions", winnerIds: ["alice"] },
};

/** Reports `event` to a platform that answers with `statuses` in turn; returns what it received. */
async function report(statuses: number[]) {
  const received: { auth?: string; body: unknown }[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    received.push({ auth: req.headers.authorization, body: JSON.parse(body) });
    res.writeHead(statuses[received.length - 1] ?? 200).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  await createPlatformReporter(`http://127.0.0.1:${port}`, "secret", [1, 1])(event);
  await new Promise((r) => server.close(r));
  return received;
}

describe("createPlatformReporter", () => {
  let logged: ReturnType<typeof jest.spyOn>;
  beforeEach(() => {
    logged = jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => logged.mockRestore());

  it("sends the event with the secret", async () => {
    expect(await report([200])).toEqual([{ auth: "Bearer secret", body: event }]);
    expect(logged).not.toHaveBeenCalled();
  });

  it("retries a failure until it gets through", async () => {
    expect(await report([500, 503, 200])).toHaveLength(3);
    expect(logged).not.toHaveBeenCalled();
  });

  it("logs and gives up after the last retry", async () => {
    expect(await report([500, 500, 500])).toHaveLength(3);
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it("doesn't retry a refusal", async () => {
    expect(await report([401])).toHaveLength(1);
    expect(logged).toHaveBeenCalledTimes(1);
  });
});

describe("checkEventsUrl", () => {
  it("accepts https anywhere", () => {
    expect(() => checkEventsUrl("https://web.example/api/game-server/events")).not.toThrow();
  });

  it("accepts plain http only to this machine", () => {
    for (const url of ["http://localhost:3000/x", "http://127.0.0.1:3000/x", "http://[::1]:3000/x"])
      expect(() => checkEventsUrl(url)).not.toThrow();
  });

  it("refuses plain http to another host", () => {
    expect(() => checkEventsUrl("http://web.example/x")).toThrow(/https/);
    expect(() => checkEventsUrl("http://localhost.example/x")).toThrow(/https/);
  });

  it("refuses other schemes and junk", () => {
    expect(() => checkEventsUrl("ftp://web.example/x")).toThrow(/https/);
    expect(() => checkEventsUrl("not a url")).toThrow(/valid URL/);
  });
});
