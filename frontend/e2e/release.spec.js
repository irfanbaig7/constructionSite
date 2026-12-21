import { expect, test } from "@playwright/test";

const widths = [320, 375, 390, 768, 1024, 1440];
const project = {
    id: "fixture", name: "Demo House", owner: "Demo Owner", location: "Demo location",
    budget: 1000, received: 100, progress: 25, status: "in_progress",
    startDate: "2026-01-01", expectedEnd: "2026-12-30", milestones: [{ name: "Foundation", status: "active" }],
};

async function fitsViewport(page) {
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
}

for (const width of widths) {
    test(`public pages fit at ${width}px in both themes`, async ({ page }, info) => {
        await page.setViewportSize({ width, height: 900 });
        const pageErrors = [];
        page.on("pageerror", (error) => pageErrors.push(error.message));
        await page.goto("/");
        for (const theme of ["dark", "light"]) {
            await page.evaluate((value) => localStorage.setItem("theme", value), theme);
            for (const [route, heading] of [["/", /build smart/i], ["/login", /welcome back/i], ["/signup", /create your account/i]]) {
                await page.goto(route);
                await expect(page.getByRole("heading", { name: heading }).first()).toBeVisible();
                if (theme === "light") await expect(page.locator("html")).toHaveClass(/\blight\b/);
                else await expect(page.locator("html")).not.toHaveClass(/\blight\b/);
                await fitsViewport(page);
                if (width === 390 || width === 1440)
                    await page.screenshot({ path: info.outputPath(`${route.slice(1) || "landing"}-${theme}.png`), fullPage: true });
            }
        }
        expect(pageErrors).toEqual([]);
    });
}

test("login waits for the backend and retries after a gateway error", async ({ page }) => {
    const user = { id: "fixture", role: "contractor", name: "Demo User", email: "demo@example.test" };
    let loginAttempts = 0;
    let healthChecks = 0;
    await page.route("**/api/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === "/api/auth/login" && ++loginAttempts === 1)
            return route.fulfill({ status: 502, contentType: "text/html", body: "Starting up" });
        if (path === "/api/health") {
            const ready = ++healthChecks > 1;
            return route.fulfill({ status: ready ? 200 : 503, json: { ok: ready } });
        }
        return route.fulfill({ json: path.startsWith("/api/auth/") ? { user } : [] });
    });
    await page.goto("/login");
    await page.getByLabel("Email").fill(user.email);
    await page.getByLabel("Password", { exact: true }).fill("FixturePass123");
    await page.getByRole("button", { name: /login/i }).click();
    await expect(page.getByRole("status")).toContainText("SiteProof is starting up");
    await expect(page).toHaveURL(/\/contractor\/dashboard$/);
    expect(loginAttempts).toBe(2);
    expect(healthChecks).toBe(2);
});

test("login shows incorrect credentials without starting recovery", async ({ page }) => {
    let apiCalls = 0;
    await page.route("**/api/**", (route) => {
        apiCalls++;
        return route.fulfill({ status: 401, json: { message: "Incorrect email or password." } });
    });
    await page.goto("/login");
    await page.getByLabel("Email").fill("demo@example.test");
    await page.getByLabel("Password", { exact: true }).fill("FixturePass123");
    await page.getByRole("button", { name: /login/i }).click();
    await expect(page.getByText("Incorrect email or password.")).toBeVisible();
    expect(apiCalls).toBe(1);
});

for (const role of ["contractor", "homeowner"]) {
    test(`${role} dashboard and logo route on mobile and desktop`, async ({ page }, info) => {
        const user = { id: "fixture", role, name: "Demo User", email: "demo@example.test" };
        const secondProject = { ...project, id: "fixture-two", name: "Second Demo House" };
        const pageErrors = [];
        page.on("pageerror", (error) => pageErrors.push(error.message));
        await page.route("**/api/**", async (route) => {
            const path = new URL(route.request().url()).pathname;
            let json = [];
            if (path.endsWith("/auth/me")) json = { user };
            if (path === "/api/projects") json = role === "homeowner" ? [project, secondProject] : [project];
            if (path === "/api/projects/fixture") json = { project, payments: [] };
            if (path === "/api/projects/fixture-two") json = { project: secondProject, payments: [] };
            if (path.endsWith("/updates")) json = [{
                id: "fixture-update", at: "2026-11-25T12:30:00.000Z", summary: "Foundation demo update", workers: 2,
                photos: [], materials: [], deliveries: [],
            }];
            return route.fulfill({ json, headers: {
                "Access-Control-Allow-Origin": "http://localhost:3187",
                "Access-Control-Allow-Credentials": "true",
            } });
        });
        const title = role === "homeowner" ? /your project, at a glance/i : /welcome back/i;
        for (const width of [390, 1440]) {
            await page.setViewportSize({ width, height: 900 });
            await page.goto(`/${role}/dashboard`);
            await expect(page.getByRole("heading", { name: title }).first()).toBeVisible();
            if (role === "homeowner") {
                await expect(page.getByText("Foundation demo update")).toBeVisible();
                const order = await page.locator("main").evaluate((main) => [...main.querySelectorAll("section[id]")].map((section) => section.id));
                expect(order.slice(0, 3)).toEqual(["updates", "actions", "overview"]);
            }
            await fitsViewport(page);
            await page.screenshot({ path: info.outputPath(`dashboard-${width}.png`), fullPage: true });
            if (role === "homeowner") {
                await page.getByRole("combobox", { name: "Viewing project" }).selectOption("fixture-two");
                await expect(page.getByRole("heading", { name: "Second Demo House" })).toBeVisible();
            }
            if (role === "contractor" && width === 390) await page.getByRole("button", { name: "Open menu" }).click();
            await page.getByRole("link", { name: /siteproof/i }).click();
            await expect(page).toHaveURL(new RegExp(`/${role}/dashboard$`));
        }
        expect(pageErrors).toEqual([]);
    });
}

test("contractor and homeowner remain signed in independently in the same browser", async ({ context, page }) => {
    const users = {
        contractor: { id: "builder", role: "contractor", name: "Demo Builder", email: "builder@example.test" },
        homeowner: { id: "owner", role: "homeowner", name: "Demo Owner", email: "owner@example.test" },
    };
    const active = new Set();
    await context.route("**/api/**", async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        const role = request.headers()["x-siteproof-role"];
        if (path === "/api/auth/login") {
            const user = Object.values(users).find(({ email }) => email === request.postDataJSON().email);
            active.add(user.role);
            return route.fulfill({ json: { user } });
        }
        if (!active.has(role)) return route.fulfill({ status: 401, json: { message: "Login required." } });
        if (path === "/api/auth/logout") {
            active.delete(role);
            return route.fulfill({ json: { ok: true } });
        }
        if (path === "/api/auth/me") return route.fulfill({ json: { user: users[role] } });
        return route.fulfill({ json: [] });
    });
    const owner = await context.newPage();
    async function loginAs(tab, role) {
        await tab.goto("/login");
        await tab.getByLabel("Email").fill(users[role].email);
        await tab.getByLabel("Password", { exact: true }).fill("FixturePass123");
        await tab.getByRole("button", { name: /login/i }).click();
        await expect(tab).toHaveURL(new RegExp(`/${role}/dashboard$`));
    }
    async function verifyProfile(tab, role) {
        await tab.getByRole("button", { name: "Open profile menu" }).click();
        await expect(tab.getByText(users[role].email, { exact: true })).toBeVisible();
    }
    await loginAs(page, "contractor");
    await loginAs(owner, "homeowner");
    await page.reload();
    await owner.reload();
    await verifyProfile(page, "contractor");
    await verifyProfile(owner, "homeowner");
    await owner.getByRole("button", { name: "Logout" }).click();
    await expect(owner).toHaveURL(/\/login$/);
    await page.reload();
    await verifyProfile(page, "contractor");
});
