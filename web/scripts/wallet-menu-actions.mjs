export async function openWalletMenuAction(page, action, options) {
  const labels = { deposit: /^(Deposit|入金)$/, withdraw: /^(Withdraw|出金)$/ };
  await page.locator('[data-f="wallet-more"]').click(options);
  await page.getByRole('menuitem', { name: labels[action] }).click(options);
}
