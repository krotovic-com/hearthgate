import { execFileSync } from "node:child_process";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { server } from "./server";

const PASSWORD = "correct horse battery staple";
const DOMAIN = "app.example.test";

/** A request through the gateway's public port, as a visitor would send it. */
function visit(path = "/"): Promise<{ status: number; body: string }> {
  const { publicPort } = server();
  return new Promise((ok, fail) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port: publicPort,
        path,
        headers: { host: DOMAIN },
        agent: false,
      },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => ok({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on("error", fail);
    req.end();
  });
}

async function eventually(
  check: () => Promise<boolean>,
  what: string,
): Promise<void> {
  for (let i = 0; i < 50; i++) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function accessible(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    ),
  ).toEqual([]);
}

async function login(page: Page): Promise<void> {
  await page.goto(server().baseURL);
  await page.getByLabel("Username").fill("admin");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(
    page.getByRole("heading", { name: "Overview", level: 1 }),
  ).toBeVisible();
}

async function applyDraft(page: Page, expectInDiff: string): Promise<void> {
  await page.getByRole("button", { name: "Review and apply" }).click();
  const dialog = page.getByRole("dialog", { name: "Review changes" });
  await expect(dialog.getByLabel("Changes", { exact: true })).toContainText(
    expectInDiff,
  );
  await dialog.getByRole("button", { name: "Apply changes" }).click();
  await expect(page.getByText(/Applied as revision \d+/)).toBeVisible();
}

test.describe.serial("dashboard", () => {
  test("first-run setup creates the admin account", async ({ page }) => {
    const { bin, config, baseURL } = server();
    const code = execFileSync(bin, ["-c", config, "setup-code"])
      .toString()
      .trim();
    await page.goto(baseURL);
    await expect(
      page.getByRole("heading", { name: "Create the admin account" }),
    ).toBeVisible();
    await accessible(page);
    await page.getByLabel("Setup code").fill(code);
    await page.getByLabel("Username").fill("admin");
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByLabel("Repeat password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(
      page.getByRole("heading", { name: "Overview", level: 1 }),
    ).toBeVisible();
    await expect(page.getByText("Publish your first service")).toBeVisible();
  });

  test("publishes a service without touching a config file", async ({
    page,
  }) => {
    const { publicPort, upstreamPort } = server();
    await login(page);

    await page.getByRole("button", { name: "Add a service" }).click();
    const svc = page.getByRole("dialog", { name: "Add a service" });
    await svc.getByLabel("Host").fill("127.0.0.1");
    await svc.getByLabel("Name", { exact: true }).fill("app");
    await svc.getByLabel("Port", { exact: true }).fill(String(upstreamPort));
    await svc.getByRole("button", { name: "Add to draft" }).click();

    await page
      .getByRole("link", { name: "Public interfaces", exact: true })
      .click();
    await page.getByRole("button", { name: "Add public interface" }).click();
    const iface = page.getByRole("dialog", { name: "Add a public interface" });
    await iface.getByLabel("Domains").fill(DOMAIN);
    await expect(iface.getByLabel("Name", { exact: true })).toHaveValue(
      "app-example-test",
    );
    // A plain HTTP port keeps the test away from Let's Encrypt.
    await iface.getByRole("button", { name: "Remove port 80" }).click();
    await iface.getByLabel("Port", { exact: true }).fill(String(publicPort));
    await iface.getByLabel("Handles").selectOption("http");
    await iface.getByRole("button", { name: "Add to draft" }).click();

    await page.getByRole("link", { name: "Routes", exact: true }).click();
    await page.getByRole("button", { name: "New route" }).click();
    await page.getByRole("button", { name: "Save to draft" }).click();
    await expect(page.getByText("3 changes not applied yet")).toBeVisible();

    await applyDraft(page, `+domains = ["${DOMAIN}"]`);
    await eventually(
      async () => (await visit("/hi")).body === "hello from upstream /hi",
      "the route to serve",
    );

    await page.getByRole("link", { name: "Services", exact: true }).click();
    await page.getByRole("link", { name: "app", exact: true }).click();
    await expect(
      page.getByRole("complementary").getByText("Running"),
    ).toBeVisible();
  });

  test("history shows diffs and rolls back", async ({ page }) => {
    await login(page);
    await page.getByRole("link", { name: "Routes", exact: true }).click();
    await page.getByRole("link", { name: /app-example-test/ }).click();
    await page.getByRole("button", { name: "Delete" }).click();
    await applyDraft(page, "-[[routes]]");
    // The port answers 404 or is closed, depending on whether anything else uses it.
    await eventually(
      () =>
        visit().then(
          (r) => r.status !== 200,
          () => true,
        ),
      "the route to go away",
    );

    await page.getByRole("link", { name: "History", exact: true }).click();
    await page.getByRole("link", { name: /#1/ }).click();
    await expect(page.getByLabel("Changes", { exact: true })).toContainText(
      "+[[routes]]",
    );
    await page.getByRole("button", { name: "Roll back to this" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Roll back" })
      .click();
    await expect(page.getByText(/Revision 1 is running again/)).toBeVisible();
    await eventually(
      async () => (await visit()).status === 200,
      "the rollback to apply",
    );
  });

  test("firewall rules and blocklists go through the draft", async ({
    page,
  }) => {
    await login(page);
    await page.getByRole("link", { name: "Firewall", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "The firewall is off" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Add rule" }).click();
    const rule = page.getByRole("dialog", { name: "Add a firewall rule" });
    await rule.getByLabel("Name").fill("ssh-from-office");
    await rule.getByLabel("From").fill("192.0.2.0/24, 198.51.100.7");
    await rule.getByLabel("Ports").fill("22");
    await rule.getByRole("button", { name: "Add to draft" }).click();
    await expect(
      page.getByText("From 192.0.2.0/24, 198.51.100.7 to 22/tcp"),
    ).toBeVisible();

    await page.getByRole("button", { name: "Blocklists", exact: true }).click();
    const lists = page.getByRole("dialog", { name: "Blocklists" });
    await lists.getByRole("button", { name: "Add firehol-level1" }).click();
    await lists.getByLabel("Countries").fill("xx, YY");
    await lists.getByRole("button", { name: "Save to draft" }).click();
    await expect(
      page.getByText("firehol-level1 · countries XX, YY"),
    ).toBeVisible();

    await applyDraft(page, "ssh-from-office");
    // Stored as the server normalizes it, and the draft is clean again.
    await expect(
      page.getByRole("button", { name: "Review and apply" }),
    ).toBeHidden();
    await expect(
      page.getByText("From 192.0.2.0/24, 198.51.100.7 to 22/tcp"),
    ).toBeVisible();

    // Router port forwarding is a draft change too.
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page
      .getByRole("switch", { name: "Forward ports automatically" })
      .click();
    await expect(
      page.getByText("Turn on router port forwarding"),
    ).toBeVisible();
    await page.getByRole("button", { name: "Discard" }).click();
  });

  test("adds a VPN device and shows its configuration once", async ({
    page,
  }) => {
    await login(page);
    await page.getByRole("link", { name: "VPN peers", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "The VPN is off" }),
    ).toBeVisible();

    // Devices connect to the public domain unless told otherwise.
    await expect(page.getByText("Now app.example.test:51820.")).toBeVisible();
    await page.getByLabel("Device name").fill("Kitchen tablet");
    await expect(
      page.getByText(
        "Gets address 10.88.0.2 and the name kitchen-tablet.home.internal.",
      ),
    ).toBeVisible();
    await page.getByLabel("Devices connect to").fill("vpn.example.test");
    await page.getByLabel("Devices connect to").press("Tab");
    await page.getByText("Only some services").click();
    await page.getByRole("checkbox", { name: "app" }).check();
    await accessible(page);
    await page.getByRole("button", { name: "Create device" }).click();

    const card = page.locator("#add-device");
    await expect(
      card.getByRole("img", {
        name: "WireGuard configuration for kitchen-tablet",
      }),
    ).toBeVisible();
    await expect(
      card.getByText(
        "kitchen-tablet gets 10.88.0.2. Apply the draft so it can connect.",
      ),
    ).toBeVisible();
    const download = page.waitForEvent("download");
    await card.getByRole("link", { name: "Download .conf" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("kitchen-tablet.conf");
    const conf = await new Promise<string>((ok, fail) => {
      file.createReadStream().then((stream) => {
        let text = "";
        stream.on("data", (c) => (text += c));
        stream.on("end", () => ok(text));
        stream.on("error", fail);
      }, fail);
    });
    expect(conf).toContain("Endpoint = vpn.example.test:51820");
    expect(conf).toContain("DNS = 10.88.0.1, home.internal");
    expect(conf).toMatch(/PrivateKey = [A-Za-z0-9+/]{43}=/);
    await accessible(page);
    await page.screenshot({
      path: "test-results/vpn-peers.png",
      fullPage: true,
    });

    // The device is in the draft, with the VPN turned on.
    const row = page
      .getByRole("listitem")
      .filter({ hasText: "kitchen-tablet.home.internal" });
    await expect(row.getByText("Not applied")).toBeVisible();
    await expect(row.getByText("Only app")).toBeVisible();
    await expect(page.getByText("Add VPN device kitchen-tablet")).toBeVisible();
    await expect(page.getByText("Turn on the VPN")).toBeVisible();

    await row.getByRole("button", { name: "Edit kitchen-tablet" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit kitchen-tablet" });
    await dialog.getByText("Everything").click();
    await accessible(page);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(row.getByText("Everything")).toBeVisible();

    // Applying would start a real WireGuard interface, so leave it here.
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByText("No devices yet")).toBeVisible();
  });

  test("containers and stacks go through the draft", async ({ page }) => {
    await login(page);
    await page.getByRole("link", { name: "Containers", exact: true }).click();
    // The test server runs without Docker.
    await expect(page.getByText("Managed Docker is off.")).toBeVisible();

    await page.getByRole("button", { name: "Add container" }).click();
    const editor = page.getByRole("dialog", { name: "Add a container" });
    await editor.getByLabel("Image").fill("ghcr.io/example/whoami:v1.10");
    await expect(editor.getByLabel("Name", { exact: true })).toHaveValue(
      "whoami",
    );
    await editor
      .getByLabel("Environment variables")
      .fill("TZ=Europe/Prague\nbad line");
    await editor.getByLabel("Volumes").fill("/srv/whoami:/data:ro");
    await editor.getByRole("button", { name: "Add to draft" }).click();
    await expect(
      editor.getByText('"bad line" is not KEY=value.'),
    ).toBeVisible();
    await editor.getByLabel("Environment variables").fill("TZ=Europe/Prague");
    await editor.getByLabel("Port inside the container").fill("8080");
    await accessible(page);
    await editor.getByRole("button", { name: "Add to draft" }).click();
    const row = page
      .getByRole("listitem")
      .filter({ hasText: "example/whoami" });
    await expect(row.getByText("Not applied")).toBeVisible();

    await page.getByRole("button", { name: "Add stack" }).click();
    const stack = page.getByRole("dialog", { name: "Add a stack" });
    await stack.getByLabel("Name", { exact: true }).fill("notes");
    await stack
      .getByLabel("Compose file")
      .fill("services:\n  app:\n    image: nginx:1.27\n");
    await stack.getByLabel("Variables (.env)").fill("PASSWORD=secret");
    await accessible(page);
    await stack.getByRole("button", { name: "Add to draft" }).click();
    await expect(
      page.getByText("Not applied yet", { exact: true }),
    ).toBeVisible();

    // The container comes with a service a route can use.
    await expect(page.getByText("Add container whoami")).toBeVisible();
    await expect(page.getByText("Add service whoami")).toBeVisible();
    await expect(page.getByText("Add stack notes")).toBeVisible();
    await accessible(page);
    await page.getByRole("button", { name: "Review and apply" }).click();
    const review = page.getByRole("dialog", { name: "Review changes" });
    await expect(review.getByLabel("Changes", { exact: true })).toContainText(
      'image = "ghcr.io/example/whoami:v1.10"',
    );
    await expect(review.getByLabel("Changes", { exact: true })).toContainText(
      'network = "hearthgate"',
    );
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByText("No containers yet")).toBeVisible();
  });

  // Installs a real nftables ruleset, so it only runs when asked for (as
  // root, in a throwaway machine or container).
  test("notification targets go through the draft", async ({ page }) => {
    await login(page);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByLabel("Name", { exact: true }).fill("phone");
    await page
      .getByLabel("URL", { exact: true })
      .fill("https://ntfy.example/hearthgate");
    await page.getByRole("button", { name: "Add webhook" }).click();
    await expect(
      page.getByText("https://ntfy.example/hearthgate"),
    ).toBeVisible();
    await expect(page.getByText("Change notifications")).toBeVisible();
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(
      page.getByText("https://ntfy.example/hearthgate"),
    ).toBeHidden();
  });

  test("registry logins are stored without showing the token again", async ({
    page,
  }) => {
    await login(page);
    await page.goto(`${server().baseURL}/settings?section=registries`);
    const section = page.locator("#registries");
    await expect(section.getByText("No logins.")).toBeVisible();
    await section.getByLabel("Registry", { exact: true }).fill("ghcr.io");
    await section.getByLabel("User name", { exact: true }).fill("octocat");
    await section
      .getByLabel("Password or access token", { exact: true })
      .fill("ghp_e2e_secret");
    await expect(
      section.getByRole("link", { name: "classic personal access token" }),
    ).toHaveAttribute("href", /scopes=read:packages/);
    await section.getByRole("button", { name: "Store login" }).click();
    await expect(section.getByText("Login for ghcr.io stored.")).toBeVisible();
    await expect(section.getByText("as octocat")).toBeVisible();
    await expect(page.getByText("ghp_e2e_secret")).toHaveCount(0);
    await accessible(page);
    await section
      .getByRole("button", { name: "Remove login for ghcr.io" })
      .click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(section.getByText("No logins.")).toBeVisible();
  });

  test("AI review with a local model: redacted, fix through the draft", async ({
    page,
  }) => {
    // A stand-in for Ollama's OpenAI-compatible API.
    const bodies: string[] = [];
    const fake = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        bodies.push(body);
        const answer = {
          summary: "One thing to change.",
          findings: [
            {
              severity: "medium",
              area: "notifications",
              title: "Security events are not sent anywhere specific",
              detail: "Choose which events you want.",
              fix: {
                summary: "Send only security events",
                changes: [
                  {
                    op: "add",
                    path: "/notifications/events",
                    value_json: '["security"]',
                  },
                ],
              },
            },
          ],
        };
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(answer) } }],
          }),
        );
      });
    });
    await new Promise<void>((ok) => fake.listen(0, "127.0.0.1", ok));
    const port = (fake.address() as AddressInfo).port;
    try {
      await login(page);
      await page.getByRole("link", { name: "AI review", exact: true }).click();
      await expect(page.getByText("The AI assistant is off")).toBeVisible();
      await accessible(page);
      await page.getByRole("button", { name: "Set up the assistant" }).click();
      await page.getByRole("switch", { name: "Use the AI assistant" }).click();
      await page
        .getByRole("combobox", { name: "Provider" })
        .selectOption("openai-compatible");
      await page.getByLabel("Model", { exact: true }).fill("llama3.1");
      await page.getByLabel("Model", { exact: true }).press("Tab");
      await page
        .getByLabel("Endpoint", { exact: true })
        .fill(`http://127.0.0.1:${port}/v1`);
      await page.getByLabel("Endpoint", { exact: true }).press("Tab");
      await page
        .getByRole("button", { name: "Show exactly what is sent" })
        .click();
      const preview = page.getByLabel("Request body");
      await expect(preview).toContainText("<DOMAIN_1>");
      await expect(preview).not.toContainText("example.test");
      await accessible(page);
      expect(bodies).toHaveLength(0);
      await applyDraft(page, "openai-compatible");

      await page.getByRole("link", { name: "AI review", exact: true }).click();
      await page.getByRole("button", { name: "Run review now" }).click();
      await expect(
        page.getByRole("heading", {
          name: "Security events are not sent anywhere specific",
        }),
      ).toBeVisible();
      expect(bodies).toHaveLength(1);
      expect(bodies[0]).not.toContain("example.test");
      expect(bodies[0]).not.toContain("127.0.0.1:" + server().upstreamPort);
      await accessible(page);
      await page.getByRole("button", { name: "Put fix in draft" }).click();
      await expect(page.getByText(/is in your draft/)).toBeVisible();
      await page.screenshot({ path: "test-results/ai-review.png", fullPage: true });
      await applyDraft(page, "security");
    } finally {
      fake.close();
    }
  });

  test("Ask AI: docked chat with context, changes only when applied", async ({
    page,
  }) => {
    const bodies: string[] = [];
    const fake = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        bodies.push(body);
        const answer =
          bodies.length === 1
            ? {
                reply:
                  "Let's set up the wiki. **First, the service.**\n\n- It listens on `8090`\n- <img src=x onerror=alert(1)> stays text\n\nSee [the route list](/routes).",
                proposals: [
                  {
                    kind: "service",
                    title: "Add the wiki service",
                    summary: "An external service on port 8090.",
                    step: 1,
                    changes: [
                      {
                        op: "add",
                        path: "/services/-",
                        value_json: JSON.stringify({
                          name: "wiki",
                          kind: "external",
                          host: "127.0.0.1",
                          ports: { http: 8090 },
                        }),
                      },
                    ],
                  },
                ],
                plan: {
                  title: "Publish the wiki",
                  steps: [
                    { title: "Add the service", detail: "", done: false },
                    { title: "Add a route", detail: "", done: false },
                  ],
                },
                suggestions: ["What next?"],
              }
            : {
                reply: "Fill in the name and the address, then save.",
                proposals: [],
                plan: { title: "", steps: [] },
                suggestions: [],
              };
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(answer) } }],
          }),
        );
      });
    });
    await new Promise<void>((ok) => fake.listen(0, "127.0.0.1", ok));
    const port = (fake.address() as AddressInfo).port;
    try {
      await login(page);
      await page.goto(`${server().baseURL}/settings?section=ai`);
      await page
        .getByLabel("Endpoint", { exact: true })
        .fill(`http://127.0.0.1:${port}/v1`);
      await page.getByLabel("Endpoint", { exact: true }).press("Tab");
      await applyDraft(page, String(port));

      await page.getByRole("link", { name: "Services", exact: true }).click();
      await page.keyboard.press("ControlOrMeta+j");
      const panel = page.getByRole("complementary", { name: "Ask AI" });
      await expect(panel).toBeVisible();
      await expect(panel.getByLabel("Message Ask AI")).toBeFocused();
      await expect(panel.getByLabel("What Ask AI can see")).toContainText(
        "Services",
      );
      await accessible(page);

      await panel.getByLabel("Message Ask AI").fill("Help me publish a wiki");
      await panel.getByLabel("Message Ask AI").press("Enter");
      await expect(panel.getByText("First, the service.")).toBeVisible();
      // The reply is Markdown, rendered without any HTML from the text.
      await expect(
        panel.locator("strong", { hasText: "First, the service." }),
      ).toBeVisible();
      await expect(panel.locator("li code", { hasText: "8090" })).toBeVisible();
      await expect(panel.getByText("<img src=x onerror=alert(1)>")).toBeVisible();
      await expect(panel.locator(".log img")).toHaveCount(0);
      await expect(panel.getByRole("link", { name: "the route list" })).toHaveAttribute(
        "href",
        "/routes",
      );
      await expect(panel.getByText("Publish the wiki")).toBeVisible();
      await expect(panel.getByText("0 of 2 done")).toBeVisible();
      expect(bodies).toHaveLength(1);
      expect(bodies[0]).toContain("Services");
      expect(bodies[0]).not.toContain(DOMAIN);
      await accessible(page);

      // Nothing changed yet.
      const main = page.locator("main");
      await expect(main.getByText("wiki", { exact: true })).toHaveCount(0);
      await panel.getByRole("button", { name: "Apply" }).click();
      await expect(panel.getByText(/Applied · revision \d+/)).toBeVisible();
      await expect(main.getByText("wiki", { exact: true }).first()).toBeVisible();

      // The panel stays usable beside a dialog, and sees it.
      await main.getByRole("button", { name: "Add service" }).click();
      const dialog = page.getByRole("dialog", { name: "Add a service" });
      await expect(dialog).toBeVisible();
      await expect(panel.getByLabel("What Ask AI can see")).toContainText(
        "Dialog: Add a service",
      );
      await accessible(page);
      await panel.getByLabel("Message Ask AI").fill("What goes in here?");
      await panel.getByLabel("Message Ask AI").press("Enter");
      await expect(panel.getByText("Fill in the name")).toBeVisible();
      expect(bodies[1]).toContain("Add a service");
      expect(bodies[1]).toContain("Add the wiki service");
      await page.screenshot({ path: "test-results/ask-ai.png" });
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();

      // The chat survives moving around, and the change can be undone.
      await page.getByRole("link", { name: "Routes", exact: true }).click();
      await expect(panel.getByText("You opened Routes")).toBeVisible();
      await panel.getByRole("button", { name: "Undo" }).click();
      await expect(panel.getByText("Undone", { exact: true })).toBeVisible();
      await page.getByRole("link", { name: "Services", exact: true }).click();
      await expect(main.getByText("wiki", { exact: true })).toHaveCount(0);

      // A second chat in its own tab, without the screen as context.
      const screenSent = /\\"screen\\": \\"Services\\"/;
      expect(bodies[1]).toMatch(screenSent);
      await panel.getByRole("button", { name: "New chat" }).click();
      await expect(panel.getByText("How can I help?")).toBeVisible();
      await panel
        .getByRole("button", { name: "Remove Services from this chat's context" })
        .click();
      await expect(
        panel.getByRole("button", { name: "Add Services to this chat's context" }),
      ).toBeVisible();
      await accessible(page);
      await panel.getByLabel("Message Ask AI").fill("A general question");
      await panel.getByLabel("Message Ask AI").press("Enter");
      await expect(panel.getByText("Fill in the name")).toBeVisible();
      expect(bodies[2]).not.toMatch(screenSent);
      expect(bodies[2]).not.toContain("Add the wiki service");
      await page.screenshot({ path: "test-results/ask-ai-tabs.png" });

      // The first chat is as it was.
      await panel.getByRole("button", { name: "Help me publish a wiki", exact: true }).click();
      await expect(panel.getByText("First, the service.")).toBeVisible();
      await expect(panel.locator(".log").getByText("A general question")).toHaveCount(0);
      await panel
        .getByRole("button", { name: "Close chat “A general question”" })
        .click();
      await expect(
        panel.getByRole("button", { name: "A general question" }),
      ).toHaveCount(0);
      await panel.getByRole("button", { name: "Clear chat" }).click();
      await expect(panel.getByText("How can I help?")).toBeVisible();
      await panel.getByRole("button", { name: "Close Ask AI" }).click();
      await expect(panel).toBeHidden();
    } finally {
      fake.close();
    }
  });

  test("a firewall change is kept once the dashboard confirms it", async ({
    page,
  }) => {
    test.skip(
      process.env.HEARTHGATE_E2E_FIREWALL !== "1",
      "set HEARTHGATE_E2E_FIREWALL=1 to run",
    );
    await login(page);
    await page.getByRole("link", { name: "Firewall", exact: true }).click();
    await page.getByRole("button", { name: "Turn on the firewall" }).click();
    await applyDraft(page, "enabled = true");
    await expect(page.getByText("Firewall change confirmed")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("Deny all")).toBeVisible();
    await page.screenshot({
      path: "test-results/firewall-on.png",
      fullPage: true,
    });
    // The blocked traffic list, with drops the test can't send for real.
    const drops = [
      { source: "203.0.113.7", protocol: "tcp", port: 22, reason: "policy", packets: 41, last_seen_secs: 30 },
      { source: "203.0.113.7", protocol: "tcp", port: 3389, reason: "policy", packets: 12, last_seen_secs: 300 },
      { source: "198.51.100.23", protocol: "tcp", port: 443, reason: "blocklist", packets: 96, last_seen_secs: 120 },
      { source: "2001:db8::42", protocol: "udp", port: 53, reason: "rate-limit", packets: 7, last_seen_secs: 2400 },
    ];
    await page.route("**/api/v1/firewall/recent**", (route) =>
      route.fulfill({ json: drops }),
    );
    await page.reload();
    const blocked = page.locator("#blocked");
    await expect(blocked.getByRole("row")).toHaveCount(5);
    await expect(blocked.getByRole("row").nth(1)).toContainText("198.51.100.23");
    await blocked.getByLabel("Search").fill("22");
    await expect(blocked.getByRole("row")).toHaveCount(2);
    await blocked.getByLabel("Search").fill("");
    await blocked.getByLabel("One row per").selectOption("source");
    await expect(blocked.getByRole("row")).toHaveCount(4);
    await expect(blocked.getByText("22/tcp, 3389/tcp")).toBeVisible();
    await accessible(page);
    await blocked.screenshot({ path: "test-results/blocked-traffic.png" });
    await page.screenshot({
      path: "test-results/firewall-blocked.png",
      fullPage: true,
    });
    await blocked.getByRole("button", { name: "Ban 203.0.113.7" }).click();
    const banDialog = page.getByRole("dialog", { name: "Ban an address" });
    await expect(banDialog.getByLabel("Address")).toHaveValue("203.0.113.7");
    await banDialog.getByRole("button", { name: "Cancel" }).click();
    await page.unroute("**/api/v1/firewall/recent**");
    // Still reachable and still on after the confirmation window.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Firewall", level: 1 }),
    ).toBeVisible();
    await page.getByRole("switch", { name: "Firewall" }).click();
    await applyDraft(page, "enabled = false");
  });

  test("every page passes WCAG AA checks", async ({ page }) => {
    await login(page);
    for (const [link, heading] of [
      ["Overview", "Overview"],
      ["Public interfaces", "Public interfaces"],
      ["Services", "Services"],
      ["Containers", "Containers"],
      ["Routes", "Routes"],
      ["VPN peers", "VPN peers"],
      ["Firewall", "Firewall"],
      ["AI review", "AI review"],
      ["History", "History"],
      ["Settings", "Settings"],
    ]) {
      await page.getByRole("link", { name: link, exact: true }).click();
      await expect(
        page.getByRole("heading", { name: heading, level: 1 }),
      ).toBeVisible();
      await accessible(page);
    }
    await page
      .getByRole("link", { name: "Public interfaces", exact: true })
      .click();
    await page.getByRole("button", { name: /^Edit/ }).first().click();
    await accessible(page);
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "Firewall", exact: true }).click();
    await page.getByRole("button", { name: "Edit ssh-from-office" }).click();
    await accessible(page);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Blocklists", exact: true }).click();
    await accessible(page);
  });

  test("dark mode passes WCAG AA checks and can be chosen", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await login(page);
    for (const link of [
      "Overview",
      "Public interfaces",
      "Services",
      "Routes",
      "Firewall",
      "AI review",
      "History",
      "Settings",
    ]) {
      await page.getByRole("link", { name: link, exact: true }).click();
      await expect(
        page.getByRole("heading", { name: link, level: 1 }),
      ).toBeVisible();
      await accessible(page);
    }
    await page
      .getByRole("combobox", { name: "Appearance" })
      .selectOption("light");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page
      .getByRole("combobox", { name: "Appearance" })
      .selectOption("system");
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", /./);
  });

  test("fits a phone screen, with the menu in a drawer", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      ignoreHTTPSErrors: true,
    });
    const page = await context.newPage();
    await login(page);
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const link of [
      "Overview",
      "Public interfaces",
      "Services",
      "Containers",
      "Routes",
      "VPN peers",
      "Firewall",
      "AI review",
      "History",
      "Settings",
    ]) {
      await expect(nav).toBeHidden();
      await menu.click();
      await expect(menu).toHaveAttribute("aria-expanded", "true");
      await nav.getByRole("link", { name: link, exact: true }).click();
      // Following a link closes the drawer.
      await expect(nav).toBeHidden();
      await expect(
        page.getByRole("heading", { name: link, level: 1 }),
      ).toBeVisible();
      // Nothing is wider than the screen.
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        `${link} scrolls sideways`,
      ).toBeLessThanOrEqual(390);
      await accessible(page);
    }
    // Escape closes the drawer and gives focus back to the menu button.
    await menu.click();
    await expect(nav).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(nav).toBeHidden();
    await expect(menu).toBeFocused();
    // Ask AI opens over the whole screen.
    await page
      .getByRole("banner")
      .getByRole("button", { name: "Ask AI" })
      .click();
    const panel = page.getByRole("complementary", { name: "Ask AI" });
    await expect(panel).toBeVisible();
    expect((await panel.boundingBox())?.width).toBe(390);
    await page.getByRole("button", { name: "Close Ask AI" }).click();
    // The home-screen manifest is served.
    const manifest = await page.request.get(
      `${server().baseURL}/manifest.webmanifest`,
    );
    expect(manifest.ok()).toBe(true);
    expect((await manifest.json()).display).toBe("standalone");
    await context.close();
  });

  test("works with the keyboard alone", async ({ page }) => {
    await login(page);
    // Start from a fresh page load, as a keyboard user would.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Overview", level: 1 }),
    ).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("link", { name: "Skip to content" }),
    ).toBeFocused();
    // Through the logo to the navigation, then open Services with Enter.
    for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
    await expect(
      page.getByRole("link", { name: "Services", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", { name: "Services", level: 1 }),
    ).toBeFocused();
    // Dialogs keep focus inside and close with Escape.
    await page.getByRole("button", { name: "Add service" }).focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Add a service" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});
