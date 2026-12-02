"use client";
import { useEffect, useState } from "react";

const problems = [
  { tab: "Customers argue about the price", problem: "\"The board said ₹2 a page, why am I paying more?\" Price disputes at the counter waste time and goodwill.", title: "The exact price is locked before anyone pays.", solution: "Customers upload their file and pick options on their phone. HIMMER counts the pages and applies the rates you set, then shows one final total. Nothing is added later, so there is nothing to argue about.", tags: ["Your own rates", "Exact page count", "Total shown before payment"] },
  { tab: "People walk away without paying", problem: "Jobs printed first, money chased later. Some customers leave, some pay less, and you absorb the loss.", title: "Nothing prints until the payment is confirmed.", solution: "Customers pay by UPI first. A job reaches your printer only after our payment partner confirms the payment server to server, never from a screen the customer controls. If a customer prefers cash, you approve it at the counter in the agent.", tags: ["UPI first", "Server-confirmed payment", "Cash approved by you"] },
  { tab: "Files arrive over WhatsApp and pendrives", problem: "Every order starts with a transfer: a pendrive, a WhatsApp forward, an email. Files pile up on your PC and land in the wrong folder.", title: "Orders arrive ready to print, straight from the phone.", solution: "Customers scan your shop QR and upload a PDF, JPG or PNG from their phone. The job appears in your dashboard queue and prints from there. No files to receive, rename or hunt for, and none left on your PC afterwards.", tags: ["Scan your QR", "PDF, JPG, PNG", "Files removed after printing"] },
  { tab: "Strangers pick up other people's prints", problem: "A busy counter means pages sit in the tray. Anyone can walk off with a stranger's tax form or exam paper.", title: "Prints only come out when the customer is at the printer.", solution: "Each paid job carries a 4-digit release code shown on the customer's phone. The pages are released at the printer once the customer is standing there, so private documents are not left in the tray.", tags: ["4-digit release code", "No unattended prints"] },
  { tab: "A jam or empty tray means a refund fight", problem: "The printer jams halfway through a paid order. Now there is an unhappy customer, a refund request and a missing amount in your cash drawer.", title: "Failed jobs are refunded for you, automatically.", solution: "If a printer error stops a paid online job, or the job is not printed within 30 minutes, the customer is refunded through Cashfree and the job does not count towards your earnings. Your dashboard shows printer status so you can fix the problem fast.", tags: ["Automatic refunds", "Printer status", "No manual chasing"] },
  { tab: "I never know what I really earned", problem: "Notes in a diary, a drawer of cash and a bank statement that does not match. Month-end is guesswork.", title: "Every rupee is on one dashboard.", solution: "See today's jobs, pages, online and cash collections, your available balance and your payout history in one place. The 2% platform fee is shown on every payout request before you submit it, so the net amount is never a surprise.", tags: ["Live analytics", "Payout history", "Fee shown upfront"] },
];

export function ProblemSolver() {
  const [active, setActive] = useState(0);
  const p = problems[active];
  return (
    <div className="hm-solver hm-reveal" style={{ ["--d" as string]: "100ms" }}>
      <div className="hm-solver-tabs" role="tablist" aria-label="Common print shop problems">
        {problems.map((item, i) => (
          <button key={item.tab} id={`prob-tab-${i}`} role="tab" type="button" aria-selected={active === i} aria-controls="prob-panel" className="hm-solver-tab" onClick={() => setActive(i)}>
            <span className="n">{i + 1}</span>{item.tab}
          </button>
        ))}
      </div>
      <div key={active} id="prob-panel" role="tabpanel" aria-labelledby={`prob-tab-${active}`} className="hm-solver-panel">
        <span className="hm-solver-label">THE PROBLEM</span>
        <p className="hm-solver-problem">{p.problem}</p>
        <span className="hm-solver-label">HOW HIMMER SOLVES IT</span>
        <h3>{p.title}</h3>
        <p className="sol">{p.solution}</p>
        <div className="hm-solver-tags">{p.tags.map((t) => <span key={t}>{t}</span>)}</div>
      </div>
    </div>
  );
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

export function EarningsCalculator() {
  const [orders, setOrders] = useState(40);
  const [avg, setAvg] = useState(15);
  const [online, setOnline] = useState(70);
  const days = 26;
  const gross = orders * avg * days;
  const onlineGross = (gross * online) / 100;
  const fee = onlineGross * 0.02;
  const net = gross - fee;
  return (
    <div className="hm-calc hm-reveal" style={{ ["--d" as string]: "100ms" }}>
      <div className="hm-calc-card">
        <div className="hm-calc-row"><label htmlFor="c-orders">Print orders per day <output>{orders}</output></label><input id="c-orders" type="range" min={5} max={300} step={5} value={orders} onChange={(e) => setOrders(+e.target.value)} /></div>
        <div className="hm-calc-row"><label htmlFor="c-avg">Average order value <output>₹{avg}</output></label><input id="c-avg" type="range" min={3} max={150} step={1} value={avg} onChange={(e) => setAvg(+e.target.value)} /></div>
        <div className="hm-calc-row"><label htmlFor="c-online">Paid online (UPI) <output>{online}%</output></label><input id="c-online" type="range" min={0} max={100} step={5} value={online} onChange={(e) => setOnline(+e.target.value)} /></div>
      </div>
      <div className="hm-calc-result" aria-live="polite">
        <div><span className="hm-solver-label">YOU KEEP EACH MONTH (EST.)</span><div className="hm-calc-big">{inr(net)}</div></div>
        <div className="hm-calc-lines">
          <div><span>Total collected ({days} days)</span><b>{inr(gross)}</b></div>
          <div><span>Collected online</span><b>{inr(onlineGross)}</b></div>
          <div><span>HIMMER fee (2% of online)</span><b>− {inr(fee)}</b></div>
          <div><span>Cash orders fee</span><b>₹0</b></div>
        </div>
        <p className="hm-calc-note">An illustration to help you plan, not a promise of earnings. Your real numbers depend on your customers and your rates. Online earnings reach your bank when you request a payout.</p>
      </div>
    </div>
  );
}

export function RevealObserver() {
  useEffect(() => {
    const els = document.querySelectorAll<HTMLElement>(".hm-reveal");
    if (!("IntersectionObserver" in window)) { els.forEach((el) => el.classList.add("is-in")); return; }
    const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("is-in"); io.unobserve(e.target); } }), { threshold: 0.12 });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  return null;
}
