// Production WASM Worker, two separate loopback relays and a real FakeWallet-backed CDK mint.
import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import bundle from "playwright-core/lib/utilsBundle";
import { fakeRelay } from "./browser-relay.mjs";
import { listFixture } from "./engine-private-list-fixture.mjs";
import { listClient } from "./engine-private-list-client.mjs";
import { localMint } from "./wallet-setup-mint.mjs";
import { boot } from "./wallet-receive-boot.mjs";
import { scenarios } from "./wallet-receive-scenarios.mjs";
import { walletPayUiScenarios } from "./wallet-pay-ui-scenarios.mjs";
import { nutzapScenarios } from "./wallet-nutzap-scenarios.mjs";
import { addressScenarios } from "./wallet-address-scenarios.mjs";
import { addressServer } from "./wallet-address-server.mjs";
import { withdrawScenarios } from "./wallet-withdraw-scenarios.mjs";
import { sendScenarios } from "./wallet-send-scenarios.mjs";
const pkg = resolve(process.env.LAVA89_ENGINE_PKG ?? "tmp/engine-pkg");
const assert = (ok, label) => {
	if (!ok) throw Error(label);
	console.log("ok " + label);
};
const relays = [fakeRelay(), fakeRelay()];
let mint, feeMint, fixture, recipient, outsider, server, sockets, browser;
const uiMode = process.argv.includes("--pay-ui");
const nutzapMode = process.argv.includes("--nutzap");
const addressMode = process.argv.includes("--address");
const withdrawMode = process.argv.includes("--withdraw");
const address = addressMode ? addressServer() : undefined;
const sendMode = process.argv.includes("--send") || uiMode || nutzapMode || withdrawMode || addressMode;
try {
	mint = await ((withdrawMode || addressMode) ? localMint(1000, 5) : localMint());
	if (withdrawMode) feeMint = await localMint();
	if (nutzapMode) feeMint = await localMint(1000);
	fixture = await listFixture();
	if (sendMode) {
		recipient = await listFixture();
		outsider = await listFixture();
	}
	server = createServer(async (req, res) => {
		const path = new URL(req.url, "http://fixture").pathname;
		if (address && path.startsWith("/lnurl-fixture/")) return address.serve(req, res);
		if (path === "/")
			return res
				.writeHead(200, { "content-type": "text/html" })
				.end("<!doctype html><title>Wallet receive fixture</title>");
		if (path === "/worker.js")
			return res
				.writeHead(200, { "content-type": "text/javascript" })
				.end(boot(mint.origin, feeMint?.origin, addressMode));
		if (!["/lava89_engine.js", "/lava89_engine_bg.wasm"].includes(path))
			return res.writeHead(404).end();
		try {
			res
				.writeHead(200, {
					"content-type": path.endsWith(".wasm")
						? "application/wasm"
						: "text/javascript",
				})
				.end(await readFile(join(pkg, path)));
		} catch {
			res.writeHead(404).end();
		}
	});
	await new Promise((ok, bad) => {
		server.once("error", bad);
		server.listen(0, "127.0.0.1", ok);
	});
	const origin = "http://127.0.0.1:" + server.address().port,
		relay = origin.replace("http:", "ws:");
	const routes = [relay + "/", relay + "/second"];
	sockets = new bundle.wsServer({ server });
	sockets.on("connection", (socket, req) => {
		if (req.url === "/bunker") return fixture.relay(socket);
		relays[req.url === "/second" ? 1 : 0].route({
			send: (raw) => socket.readyState === 1 && socket.send(raw),
			onMessage: (fn) => socket.on("message", fn),
			onClose: (fn) => socket.on("close", fn),
		});
	});
	const pubkey = fixture.first.pubkey,
		at = Math.floor(Date.now() / 1000) - 20;
	async function event(kind, tags, offset = 0) {
		return fixture.call({
			kind,
			pubkey,
			created_at: at + offset,
			tags,
			content: "",
		});
	}
	const list = await event(
		10002,
		routes.map((r) => ["r", r]),
	);
	fixture.first.events.push(list);
	for (const fake of relays)
		for (const item of fixture.first.events) fake.add(item);
	const base = process.env.HOME + "/.cache/ms-playwright";
	const binary =
		process.env.LAVA89_CHROME ??
		join(
			base,
			(await readdir(base))
				.filter((n) => n.startsWith("chromium-"))
				.sort()
				.pop(),
			"chrome-linux64/chrome",
		);
	browser = await chromium.launch({
		executablePath: binary,
		args: ["--no-sandbox"],
	});
	const client = (kind, signer = fixture) =>
		listClient({
			browser,
			origin,
			fixture: signer,
			fake: relays[0],
			kind,
			allowedOrigins: [mint.origin, feeMint?.origin].filter(Boolean),
		});
	if (sendMode) {
		for (const signer of [recipient, outsider]) {
			const event = await signer.call({
				kind: 10002,
				pubkey: signer.first.pubkey,
				created_at: at,
				tags: routes.map((r) => ["r", r]),
				content: "",
			});
			signer.first.events.push(event);
			for (const fake of relays)
				for (const e of signer.first.events) fake.add(e);
		}
		await (addressMode ? addressScenarios : withdrawMode ? withdrawScenarios : nutzapMode ? nutzapScenarios : uiMode ? walletPayUiScenarios : sendScenarios)({
			client,
			mint,
			feeMint,
			fixture,
			recipient,
			outsider,
			relays,
			routes,
			assert,
			address,
		});
	} else
		await scenarios({ client, mint, fixture, pubkey, relays, routes, assert });
} finally {
	await browser?.close();
	await fixture?.close();
	await recipient?.close();
	await outsider?.close();
	if (sockets) {
		for (const s of sockets.clients) s.terminate();
		await new Promise((ok) => sockets.close(ok));
	}
	if (server?.listening) await new Promise((ok) => server.close(ok));
	await mint?.close();
	await feeMint?.close();
}
