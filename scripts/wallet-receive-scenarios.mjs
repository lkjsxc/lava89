// Real mint, recovery, and competing recipient clients.
import { issue, nutzap, mintCall, y } from "./wallet-receive-sender.mjs";
import { crashes } from "./wallet-receive-crashes.mjs";
export async function scenarios({
	client,
	mint,
	fixture,
	pubkey,
	relays,
	routes,
	assert,
}) {
	const command = { type: "setup", mints: [mint.origin], relays: routes };
	const relevant = (events) =>
		events.filter((e) => [7375, 7376].includes(e.kind));
	function published() {
		return relays.flatMap((r) => relevant(r.published));
	}
	async function state(c, req, predicate) {
		const out = await c.until(
			(ms) =>
				ms.some(
					(m) => m.t === "wallet.state" && m.req === req && predicate(m.state),
				),
			false,
			90000,
		);
		return out
			.filter(
				(m) => m.t === "wallet.state" && m.req === req && predicate(m.state),
			)
			.at(-1).state;
	}
	const op = (s, id, phase) =>
		s.operations?.some((o) => o.id === id && o.phase === phase);
	const first = await client("local");
	try {
		await first.send({ t: "wallet.watch", req: "watch", account: pubkey });
		await state(first, "watch", (s) => s.phase === "needs-setup");
		await first.send({
			t: "wallet.command",
			req: "preview",
			account: pubkey,
			command,
		});
		const preview = await state(first, "watch", (s) =>
			op(s, "preview", "awaiting-trust"),
		);
		await first.send({
			t: "wallet.command",
			req: "confirm",
			account: pubkey,
			command: {
				...command,
				confirm: preview.operations[0].setupPreview.approval,
			},
		});
		const ready = await state(
			first,
			"watch",
			(s) => op(s, "confirm", "complete") || op(s, "confirm", "failed"),
		);
		assert(ready.phase === "ready", "real mint setup for redemption");
		const key = ready.nutzapInfo.pubkey;
		const proof = await issue(mint.origin, 8, key);
		const event = nutzap(pubkey, mint.origin, [proof]);
		const forged = nutzap(pubkey, mint.origin, [
			{ ...proof, dleq: { ...proof.dleq, e: "01".repeat(32) } },
		]);
		const wrong = nutzap(pubkey, mint.origin, [
			await issue(mint.origin, 4, pubkey),
		]);
		for (const fake of relays)
			for (const e of [event, forged, wrong]) fake.add(e);
		async function refresh(c, req, watch = "watch") {
			await c.send({
				t: "wallet.command",
				req,
				account: pubkey,
				command: { type: "refresh" },
			});
			return state(
				c,
				watch,
				(s) =>
					op(s, req, "complete") ||
					op(s, req, "failed") ||
					s.operations?.some((o) => o.phase === "interrupted"),
			);
		}
		async function redeem(c, req, e, watch = "watch") {
			await c.send({
				t: "wallet.command",
				req,
				account: pubkey,
				command: { type: "redeem", event: e.id },
			});
			return state(c, watch, (s) =>
				["complete", "failed", "interrupted"].some((p) => op(s, req, p)),
			);
		}
		const seen = await refresh(first, "discover");
		assert(
			seen.incoming?.some((n) => n.event === event.id),
			"signed addressed nutzap discovered",
		);
		assert(
			!seen.incoming?.some((n) => n.event === wrong.id),
			"wrong lock not offered",
		);
		const rejected = await redeem(first, "forged", forged);
		assert(
			op(rejected, "forged", "failed") && published().length === 0,
			"forged DLEQ refused",
		);
		const rejectedLock = await redeem(first, "wrong", wrong);
		assert(
			op(rejectedLock, "wrong", "failed") && published().length === 0,
			"wrong lock refused",
		);
		const received = await redeem(first, "redeem", event);
		assert(
			op(received, "redeem", "complete"),
			"valid swap and publication (" + received.operations[0]?.error + ")",
		);
		assert(
			received.mints[0].available === 8,
			"eight sat available after one redemption",
		);
		assert(published().length === 4, "one token and history per relay");
		assert(
			(
				await mintCall(mint.origin, "checkstate", {
					Ys: [y(proof.secret).toHex(true)],
				})
			).states[0].state === "SPENT",
			"mint consumed input",
		);
		const replay = await redeem(first, "replay", event);
		assert(
			op(replay, "replay", "failed") && replay.mints[0].available === 8,
			"same event replay refused",
		);
		const spent = nutzap(pubkey, mint.origin, [proof], 1);
		for (const fake of relays) fake.add(spent);
		const spentResult = await redeem(first, "spent", spent);
		assert(
			op(spentResult, "spent", "failed") && published().length === 4,
			"spent proof under another event refused",
		);
		// Inject only a PENDING state for a real, otherwise valid mint proof.
		const pendingProof = await issue(mint.origin, 4, key);
		const pendingEvent = nutzap(pubkey, mint.origin, [pendingProof]);
		for (const fake of relays) fake.add(pendingEvent);
		await first.send({
			t: "fixture-control",
			pendingY: y(pendingProof.secret).toHex(true),
		});
		const denied = await redeem(first, "pending", pendingEvent);
		assert(
			op(denied, "pending", "failed") &&
				denied.operations[0]?.error === "conflict" &&
				published().length === 4,
			"PENDING checkstate refused",
		);
		await first.send({ t: "fixture-control" });
		const expected = await crashes({
			first,
			mint,
			key,
			pubkey,
			relays,
			routes,
			fixture,
			state,
			op,
			published,
			assert,
		});
		const second = await client("local");
		try {
			await second.send({ t: "wallet.watch", req: "second", account: pubkey });
			const independent = await state(
				second,
				"second",
				(s) => s.phase !== "loading",
			);
			assert(
				independent.mints[0].available === expected,
				"independent client sees balance",
			);
			const race = nutzap(pubkey, mint.origin, [
				await issue(mint.origin, 16, key),
			]);
			for (const fake of relays) fake.add(race);
			const results = await Promise.all([
				redeem(first, "race1", race),
				redeem(second, "race2", race, "second"),
			]);
			assert(
				results.filter((s, i) => op(s, i === 0 ? "race1" : "race2", "complete"))
					.length === 1,
				"competing independent clients settle once",
			);
			assert(
				published().length === 4 * (expected / 4),
				"one additional token and history per relay",
			);
		} finally {
			await second.close();
		}
	} finally {
		await first.close();
	}
}
