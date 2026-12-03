import { pairingLinkResponse } from "@/lib/agent-pairing";

export async function POST() {
  return pairingLinkResponse();
}
