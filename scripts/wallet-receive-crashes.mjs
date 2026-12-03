// Terminate actual Workers at four boundaries and recover from persisted IDB.
import { issue, nutzap } from "./wallet-receive-sender.mjs";
export async function crashes({first,mint,key,pubkey,relays,routes,fixture,state,op,published,assert}) {
	let expected = 8;
	for (const stage of [
		"before-mint",
		"after-mint",
		"before-publish",
		"after-publish",
	]) {
		const e = nutzap(pubkey, mint.origin, [await issue(mint.origin, 4, key)]);
		for (const fake of relays) fake.add(e);
		await first.send({ t: "fixture-control", stage });
		await first.send({
			t: "wallet.command",
			req: "crash-" + stage,
			account: pubkey,
			command: { type: "redeem", event: e.id },
		});
		await first.until(
			(ms) => ms.some((m) => m.t === "fixture-stage" && m.stage === stage),
			false,
			60000,
		);
		// Same origin/context and actual persisted IndexedDB; destroy the Worker, not the database.
		await first.page.evaluate(() => {
			window.worker.terminate();
			window.messages = [];
			window.worker = new Worker("/worker.js", { type: "module" });
			window.worker.onmessage = (e) => {
				if (window.messages.length < 4096) window.messages.push(e.data);
			};
			window.worker.onerror = (e) =>
				window.messages.push({ t: "worker-error", error: e.message });
		});
		await first.until(
			(ms) =>
				ms.some((m) => m.t === "ready") &&
				ms.some(
					(m) =>
						m.t === "accounts" &&
						m.accounts?.some((a) => a.author.pubkey === pubkey),
				),
		);
		await first.send({
			t: "relays",
			relays: [{ url: routes[0], read: true, write: true, search: true }],
		});
		const unlocked = await first.act({
			a: "account.unlock",
			pubkey,
			password: fixture.first.password,
		});
		assert(unlocked.ok, "reload account unlocked: " + stage);
		await first.send({ t: "wallet.watch", req: "watch", account: pubkey });
		const recovered = await state(first, "watch", (s) =>
			s.operations?.some(
				(o) =>
					o.id === e.id &&
					["complete", "interrupted", "failed"].includes(o.phase),
			),
		);
		expected += 4;
		assert(
			op(recovered, e.id, "complete") &&
				recovered.mints[0].available === expected,
			"durable recovery: " +
				stage +
				" (" +
				recovered.operations[0]?.error +
				")",
		);
		const swaps = (await first.all()).filter(
			(m) => m.t === "fixture-stage" && m.stage === "swap-dispatched",
		).length;
		assert(
			swaps === (stage === "before-mint" ? 1 : 0),
			"no duplicate swap: " + stage,
		);
		assert(
			published().length === 4 * (expected / 4 - 1),
			"one token and history pair per crash: " + stage,
		);
	}
	return expected;
}
