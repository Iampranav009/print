export const runtime = "edge";

export function GET() {
  const body = `# HIMMER

> HIMMER is a software-first print platform for India. Customers scan a QR code at a local xerox or print shop, upload a document from their phone, pay by UPI and print. Print shops join free and use the PC and printer they already own. No proprietary hardware.

## For customers

1. Scan the QR sticker at a HIMMER-connected shop (no app install, it opens in the browser).
2. Upload a PDF, JPG or PNG and choose print options.
3. See the exact price before paying. The price is locked from the shop's own rates.
4. Pay by UPI (processed by Cashfree). Some shops also accept cash at the counter.
5. A 4-digit release code appears on the phone. Confirm at the printer and the document prints.
6. If a paid print fails or is not printed within 30 minutes, the customer is refunded automatically.

Documents are private: stored with short-lived links and deleted after printing.

## For print shops (partners)

- Free to join. No setup fee, no monthly subscription, no new hardware.
- Platform fee: a flat 2% on online (UPI) payments only. Cash orders carry no fee.
- Shops set their own rates for black & white, colour, A3 and double-sided prints.
- Install the HIMMER Print Agent on the shop PC: Windows 10/11 (64-bit), a Windows 7 SP1 edition, or Raspberry Pi / Linux using CUPS. No port forwarding is needed because the agent only connects outward.
- Go live in six steps: tell us about your shop, sign in and add details, download the Print Agent, paste the one-time connection link (single use, expires in 10 minutes), choose printers and rates, print a test.
- Earnings are paid by payout request from the dashboard, reviewed by the HIMMER team, once bank or UPI details are verified.
- Dashboard: live queue, printer status, analytics, payout history.

## Key pages

- / — Homepage for customers
- /for-vendors — Print shop partner page: problems solved, install steps, pricing, FAQ
- /login — Customer sign-in
- /vendor/login — Partner sign-in
- /support — Help centre for customers and shops
- /privacy — Customer privacy policy
- /terms — Customer terms
- /refund — Refund and cancellation policy
- /vendor/privacy — Partner privacy policy
- /vendor/terms — Partner agreement

## Contact

Customers: support@himmer.in
Print shops: partners@himmer.in
Privacy: privacy@himmer.in
`;

  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
