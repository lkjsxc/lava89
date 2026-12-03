// Independent disposable sender. No production code or real money is used.
import { createHash, randomBytes } from "node:crypto";
import { secp256k1, schnorr } from "@noble/curves/secp256k1.js";

const P = secp256k1.Point;
const hash = (...bytes) =>
	createHash("sha256").update(Buffer.concat(bytes)).digest();
const hex = (bytes) => Buffer.from(bytes).toString("hex");
const scalar = (bytes) => BigInt("0x" + hex(bytes));
const randomScalar = () => {
	for (;;) {
		const raw = randomBytes(32),
			r = scalar(raw);
		if (r > 0n && r < P.Fn.ORDER) return [raw, r];
	}
};
export function y(secret) {
	const seed = hash(
		Buffer.from("Secp256k1_HashToCurve_Cashu_"),
		Buffer.from(secret),
	);
	for (let i = 0; i < 256; i++) {
		const counter = Buffer.alloc(4);
		counter.writeUInt32LE(i);
		try {
			return P.fromBytes(
				Buffer.concat([Buffer.from([2]), hash(seed, counter)]),
			);
		} catch {}
	}
	throw Error("hash-to-curve fixture");
}
export async function mintCall(origin, path, body) {
	if (!origin.startsWith("http://127.0.0.1:")) throw Error("non-loopback mint");
	const r = await fetch(
		origin + "/v1/" + path,
		body === undefined
			? { signal: AbortSignal.timeout(10000) }
			: {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
					signal: AbortSignal.timeout(10000),
				},
	);
	if (!r.ok) throw Error("local mint " + path + ": " + r.status);
	return r.json();
}
export async function issue(origin, amount, recipient) {
	const set = (await mintCall(origin, "keys")).keysets.find(
		(s) => s.unit === "sat" && s.keys[amount],
	);
	if (!set) throw Error("fixture keyset");
	const secret = JSON.stringify([
		"P2PK",
		{ nonce: hex(randomBytes(32)), data: "02" + recipient },
	]);
	const [rBytes, r] = randomScalar();
	const blinded = y(secret).add(P.BASE.multiply(r));
	const quote = await mintCall(origin, "mint/quote/bolt11", {
		amount,
		unit: "sat",
	});
	let paid = false;
	for (let i = 0; i < 100; i++) {
		if (
			(await mintCall(origin, "mint/quote/bolt11/" + quote.quote)).state ===
			"PAID"
		) {
			paid = true;
			break;
		}
		await new Promise((ok) => setTimeout(ok, 100));
	}
	if (!paid) throw Error("fake invoice did not settle");
	const { signatures } = await mintCall(origin, "mint/bolt11", {
		quote: quote.quote,
		outputs: [{ id: set.id, amount, B_: blinded.toHex(true) }],
	});
	const signature = signatures[0];
	if (!signature.dleq) throw Error("fixture mint missing DLEQ");
	return {
		id: set.id,
		amount,
		secret,
		C: P.fromHex(signature.C_)
			.subtract(P.fromHex(set.keys[amount]).multiply(r))
			.toHex(true),
		dleq: { ...signature.dleq, r: hex(rBytes) },
	};
}
export function nutzap(account, origin, proofs, offset = 0) {
	const [secret] = randomScalar();
	const pubkey = hex(schnorr.getPublicKey(secret));
	const created_at = Math.floor(Date.now() / 1000) + offset;
	const tags = [
		["p", account],
		["u", origin],
		["unit", "sat"],
		...proofs.map((p) => ["proof", JSON.stringify(p)]),
	];
	const content = "";
	const id = hash(
		Buffer.from(JSON.stringify([0, pubkey, created_at, 9321, tags, content])),
	);
	return {
		id: hex(id),
		pubkey,
		created_at,
		kind: 9321,
		tags,
		content,
		sig: hex(schnorr.sign(id, secret)),
	};
}
