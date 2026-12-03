// Real Worker and FakeWallet mint; two different disposable account authorities.
import { crashScenarios } from "./wallet-send-crashes.mjs";

export async function sendScenarios({
	client,
	mint,
	fixture,
	recipient,
	outsider,
	relays,
	routes,
	assert,
}) {
	const a = await client("local", fixture),
		b = await client("local", recipient);
	const op = (s, id, phase) =>
		s.operations?.some((o) => (!id || o.id === id) && o.phase === phase);
	const state = async (c, predicate) => {
		const messages = await c.until(
			(ms) =>
				ms.some(
					(m) =>
						m.t === "wallet.state" && m.req === "watch" && predicate(m.state),
				),
			false,
			90000,
		);
		return messages
			.filter(
				(m) =>
					m.t === "wallet.state" && m.req === "watch" && predicate(m.state),
			)
			.at(-1).state;
	};
	const cmd = (c, req, command) =>
		c.send({ t: "wallet.command", req, account: c.pubkey, command });
	const finish = (c, id) =>
		state(c, (s) =>
			["complete", "failed", "interrupted"].some((p) => op(s, id, p)),
		);
	const available = (s) =>
		s.mints.find((m) => m.url === mint.origin)?.available;
	const markers = async (c, stage) =>
		(await c.all()).filter((m) => m.t === "fixture-stage" && m.stage === stage)
			.length;
	const authored = (c, kind) =>
		relays.map((r) =>
			r.published.filter((e) => e.pubkey === c.pubkey && e.kind === kind),
		);
	async function setup(c) {
		await c.send({ t: "wallet.watch", req: "watch", account: c.pubkey });
		await state(c, (s) => s.phase === "needs-setup");
		const command = { type: "setup", mints: [mint.origin], relays: routes };
		await cmd(c, "preview", command);
		const preview = await state(c, (s) => op(s, "preview", "awaiting-trust"));
		await cmd(c, "confirm", {
			...command,
			confirm: preview.operations[0].setupPreview.approval,
		});
		const result = await finish(c, "confirm");
		assert(
			op(result, "confirm", "complete"),
			"wallet setup for distinct account",
		);
		return result;
	}
	async function deposit(c, req, amount) {
		await cmd(c, req, { type: "deposit", mint: mint.origin, amount });
		const quote = await state(
			c,
			(s) =>
				op(s, req, "awaiting-payment") ||
				op(s, req, "interrupted") ||
				op(s, req, "failed"),
		);
		assert(
			op(quote, req, "awaiting-payment"),
			"stored invoice (" + quote.operations[0]?.error + ")",
		);
		const details = quote.operations[0].quote;
		assert(
			details.amount === amount &&
				details.invoice.length > 20 &&
				details.expiresAt > Date.now(),
			"exact amount and expiry exposed",
		);
		await cmd(c, req + "-check", {
			type: "check",
			operation: details.operation,
		});
		// FakeWallet can settle shortly after the explicit check. Automatic backoff uses the stable operation ID.
		return state(c, (s) =>
			s.operations?.some(
				(o) =>
					o.type === "deposit" &&
					["complete", "failed", "interrupted"].includes(o.phase),
			),
		);
	}
	async function send(req, amount, to = b.pubkey) {
		await cmd(a, req, {
			type: "send",
			recipient: to,
			amount,
			unit: "sat",
			comment: "fixture payment",
			event: "ab".repeat(32),
		});
		return finish(a, req);
	}
	async function redeem(payment, req, expected) {
		await cmd(b, req + "-refresh", { type: "refresh" });
		const seen = await state(b, (s) => op(s, req + "-refresh", "complete"));
		assert(
			seen.incoming?.some(
				(n) => n.event === payment && n.phase === "unverified",
			),
			"receiver discovers locked send",
		);
		await cmd(b, req, { type: "redeem", event: payment });
		const result = await finish(b, req);
		assert(
			op(result, req, "complete") && available(result) === expected,
			"receiver redeems exact amount (" + result.operations[0]?.error + ")",
		);
	}
	try {
		const readyA = await setup(a),
			readyB = await setup(b);
		assert(
			readyA.nutzapInfo.pubkey !== readyB.nutzapInfo.pubkey,
			"independent receiving keys",
		);
		const noMint = await outsider.call({
			kind: 10019,
			pubkey: outsider.first.pubkey,
			created_at: Math.floor(Date.now() / 1000),
			tags: [
				["pubkey", readyB.nutzapInfo.pubkey],
				["mint", "https://no-common.invalid", "sat"],
				...routes.map((r) => ["relay", r]),
			],
			content: "",
		});
		for (const r of relays) r.add(noMint);
		const funded = await deposit(a, "deposit", 100);
		assert(
			op(funded, null, "complete") && available(funded) === 100,
			"real mint deposit 100 sat (" + funded.operations[0]?.error + ")",
		);
		assert(
			authored(a, 7375).every((es) => es.length === 1),
			"exactly one deposit token on each relay",
		);
		const before = await markers(a, "mint-http");
		const noCommon = await send("no-common", 1, outsider.first.pubkey);
		assert(
			noCommon.operations[0]?.error === "no-common-mint",
			"no common mint refusal",
		);
		const insufficient = await send("insufficient", 101);
		assert(
			insufficient.operations[0]?.error === "insufficient-funds",
			"insufficient balance refusal",
		);
		assert(
			(await markers(a, "mint-http")) === before,
			"both local refusals make zero mint HTTP requests",
		);
		const sent = await send("send21", 21);
		assert(
			op(sent, "send21", "complete") && available(sent) === 79,
			"send 21 and keep 79 sat (" + sent.operations[0]?.error + ")",
		);
		const payment = sent.operations[0].paymentEvent;
		assert(
			authored(a, 9321).every(
				(es) =>
					es.length === 1 &&
					es[0].id === payment &&
					es[0].content === "fixture payment" &&
					es[0].tags.some((t) => t[0] === "e" && t[1] === "ab".repeat(32)),
			),
			"same signed payment with target and comment",
		);
		assert(
			authored(a, 5).every(
				(es) =>
					es.length === 1 &&
					es[0].tags.some(
						(t) => t[0] === "e" && t[1] === authored(a, 7375)[0][0].id,
					),
			),
			"spent token deleted",
		);
		await redeem(payment, "redeem21", 21);
		await crashScenarios({
			a,
			b,
			fixture,
			mint,
			routes,
			cmd,
			state,
			assert,
			available,
			markers,
			authored,
			redeem,
		});
	} finally {
		await a.close();
		await b.close();
	}
}
