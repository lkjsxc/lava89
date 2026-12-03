// Drive the shipped wallet DOM and typed client against the same real Worker, not a mock state.
import { build } from "../web/node_modules/esbuild/lib/main.js";
let js;
export async function mountRealWallet(client, pubkey, zap) {
	js ??= (
		await build({
			entryPoints: ["web/scripts/wallet-real-fixture.ts"],
			bundle: true,
			write: false,
			format: "iife",
			globalName: "WalletFixture",
			target: "es2023",
			platform: "browser",
		})
	).outputFiles[0].text;
	const page = client.page;
	await page.addScriptTag({ content: js });
	await page.evaluate(({ key, zap }) => {
		window.disposeWallet = WalletFixture.mount(window.worker, key, zap);
	}, { key: pubkey, zap });
	const f = (name) => page.locator(`[data-f="wallet-${name}"]`);
	return {
		async setup(mint) {
			await f("setup").click({ timeout: 90000 });
			const mints = Array.isArray(mint) ? mint : [mint];
			for (let i = 0; i < mints.length; i++) {
				await f("mint-address").fill(mints[i]);
				await f("mint-add").click();
				await page.locator('[data-mint-phase="ready"]').nth(i).waitFor({ timeout: 90000 });
			}
			if (!(await f("create").isDisabled()))
				throw Error("create enabled before trust");
			await f("trust").check();
			await f("create").click();
			await page
				.locator('.walletv[data-phase="ready"]')
				.waitFor({ timeout: 90000 });
		},
		async openReceive() {
			await f("receive").click();
		},
		async redeem(event) {
			const row = page.locator(`[data-nutzap="${event}"]`);
			await row.locator('[data-f="wallet-redeem"]').click({ timeout: 90000 });
			await row
				.and(page.locator('[data-redeem-phase="redeemed"]'))
				.waitFor({ timeout: 90000 });
			await page
				.locator('.wtotal[data-unit="sat"] b')
				.filter({ hasText: /^8$/ })
				.waitFor({ timeout: 90000 });
			await page
				.locator(".wacts .wact-in")
				.filter({ hasText: "+8 sat" })
				.waitFor({ timeout: 90000 });
		},
		async close() {
			await page.evaluate(() => window.disposeWallet());
		},
	};
}
