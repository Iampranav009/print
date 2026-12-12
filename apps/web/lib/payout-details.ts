/** Omitted bank fields are intentionally preserved on upsert; `clear_bank: true` explicitly removes them (UPI-only). */
export function validatePayoutDetails(input: unknown): string | {
  upi_id: string;
  pan: string;
  account_holder_name?: string | null;
  account_number?: string | null;
  ifsc_code?: string | null;
  bank_name?: string | null;
  branch?: string | null;
} {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Invalid payout details";
  const body = input as Record<string, unknown>;
  const fields = ["upi_id", "pan", "account_holder_name", "account_number", "ifsc_code", "bank_name", "branch"];
  for (const key of fields) {
    if (body[key] != null && typeof body[key] !== "string") return "Payout fields must be text";
  }
  const value = (key: string) => typeof body[key] === "string" ? body[key].trim() : "";
  const upi_id = value("upi_id");
  if (!/^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z][a-zA-Z0-9]{1,}$/.test(upi_id)) return "Enter a valid UPI ID (name@handle)";
  // Cashfree Easy Split needs the vendor's PAN for KYC before it settles any money.
  const pan = value("pan").toUpperCase();
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) return "Enter a valid PAN (e.g. ABCDE1234F)";
  if (body.clear_bank === true) {
    return { upi_id, pan, account_holder_name: null, account_number: null, ifsc_code: null, bank_name: null, branch: null };
  }
  const hasBank = fields.slice(2).some(key => key in body);
  if (!hasBank) return { upi_id, pan };
  const account_holder_name = value("account_holder_name");
  const account_number = value("account_number").replace(/\s+/g, "");
  const ifsc_code = value("ifsc_code").toUpperCase();
  if (!account_holder_name) return "Account holder name is required when adding bank details";
  if (!/^\d{6,20}$/.test(account_number)) return "Account number must be 6-20 digits";
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc_code)) return "IFSC code format is invalid";
  return { upi_id, pan, account_holder_name, account_number, ifsc_code, bank_name: value("bank_name") || null, branch: value("branch") || null };
}
