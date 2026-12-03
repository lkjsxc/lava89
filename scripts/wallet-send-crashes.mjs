// Destroy the actual Worker, retaining only its browser origin's committed storage.
export async function restart(c, fixture, routes, watch = true) {
	await c.page.evaluate(() => {
		window.worker.terminate();
		window.messages = [];
		window.worker = new Worker("/worker.js", { type: "module" });
		window.worker.onmessage = (e) => {
			if (window.messages.length < 4096) window.messages.push(e.data);
		};
		window.worker.onerror = (e) =>
			window.messages.push({ t: "worker-error", error: e.message });
	});
	await c.until(
		(ms) =>
			ms.some((m) => m.t === "ready") &&
			ms.some(
				(m) =>
					m.t === "accounts" &&
					m.accounts?.some((a) => a.author.pubkey === c.pubkey),
			),
	);
	await c.send({
		t: "relays",
		relays: [{ url: routes[0], read: true, write: true, search: true }],
	});
	const unlocked = await c.act({
		a: "account.unlock",
		pubkey: c.pubkey,
		password: fixture.first.password,
	});
	if (!unlocked.ok) throw Error("reload account unlock");
	if (watch) await c.send({ t: "wallet.watch", req: "watch", account: c.pubkey });
}
export async function crashOperation({
	c,
	fixture,
	routes,
	stage,
	command,
	cmd,
	state,
	assert,
	kind,
}) {
	await c.send({ t: "fixture-control", stage });
	await cmd(c, "crash-" + stage, command);
	await c.until(
		(ms) => ms.some((m) => m.t === "fixture-stage" && m.stage === stage),
		false,
		90000,
	);
	await restart(c, fixture, routes);
	const result = await state(c, (s) =>
		s.operations?.some(
			(o) =>
				o.type === kind &&
				["complete", "failed", "interrupted"].includes(o.phase),
		),
	);
	assert(
		result.operations[0]?.phase === "complete",
		"recover " + kind + " " + stage + " (" + result.operations[0]?.error + ")",
	);
	return result;
}

export async function crashScenarios({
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
}) {
	let expected = 79;
	for (const stage of [
		"before-quote",
		"after-quote",
		"before-issue",
		"after-issue",
		"before-publish",
		"after-publish",
	]) {
		const result = await crashOperation({
			c: a,
			fixture,
			routes,
			stage,
			command: { type: "deposit", mint: mint.origin, amount: 1 },
			cmd,
			state,
			assert,
			kind: "deposit",
		});
		expected++;
		assert(
			available(result) === expected,
			"deposit recovery balance: " +
				stage +
				" (" +
				result.operations[0]?.error +
				")",
		);
		const issues = await markers(a, "issue-dispatched");
		assert(
			issues ===
				(["before-quote", "after-quote", "before-issue"].includes(stage)
					? 1
					: 0),
			"no duplicate mint issuance: " + stage,
		);
	}
	let received = 21;
	for (const stage of [
		"before-mint",
		"after-mint",
		"before-payment",
		"after-payment",
		"before-publish",
		"after-publish",
	]) {
		const result = await crashOperation({
			c: a,
			fixture,
			routes,
			stage,
			command: { type: "send", recipient: b.pubkey, amount: 1, unit: "sat" },
			cmd,
			state,
			assert,
			kind: "send",
		});
		expected--;
		assert(
			available(result) === expected,
			"send recovery balance: " +
				stage +
				" (" +
				result.operations[0]?.error +
				")",
		);
		assert(
			(await markers(a, "swap-dispatched")) ===
				(stage === "before-mint" ? 1 : 0),
			"no duplicate swap: " + stage,
		);
		received++;
		await redeem(
			result.operations[0].paymentEvent,
			"redeem-" + stage,
			received,
		);
	}
	assert(
		authored(a, 9321).every((es) => es.length === 7),
		"exactly seven payments per relay",
	);
	assert(
		authored(a, 5).every((es) => es.length === 7),
		"exactly seven deletion events per relay",
	);
	assert(
		authored(a, 7375).every((es) => es.length === 14),
		"exactly fourteen token events per relay",
	);
	assert(
		authored(a, 7376).every((es) => es.length === 14),
		"exactly fourteen history events per relay",
	);
	await restart(a, fixture, routes);
	const reloaded = await state(a, (s) => s.phase === "ready");
	assert(
		available(reloaded) === expected,
		"sender final reload correct balance",
	);
}
