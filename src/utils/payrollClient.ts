import type { User } from "firebase/auth";
import type { PayrollDraft, PayrollView } from "./payroll";

type Command =
  | { action: "access" }
  | { action: "load" | "sync"; weekStart: string }
  | { action: "save"; weekStart: string; draft: PayrollDraft; revision: number }
  | { action: "post"; weekStart: string; reviewToken: string };

export interface PayrollReply {
  allowed?: boolean;
  view?: PayrollView;
  code?: "review-changed" | "cannot-post";
  error?: string;
}

export async function requestPayroll(
  user: User, testing: boolean, command: Command, signal?: AbortSignal,
): Promise<PayrollReply> {
  const token = await user.getIdToken();
  const response = await fetch("/api/cashflow/payroll", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...command, testing }),
    signal,
  });
  return response.json();
}
